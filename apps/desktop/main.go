// Command zero-app is the Zero desktop app (decisions 0094, 0095, 0098, 0151):
// one window per connection, whose page is the web app, served through a custom
// scheme from the local daemon, a saved remote server, or a saved sandbox
// (decision 0128). It runs once per user:
// links (zero://) and `zero-app [path]` reach the first instance.
package main

import (
	"context"
	"fmt"
	"image/color"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/ui"

	"github.com/flexdinesh/zero/apps/desktop/internal/appearance"
	"github.com/flexdinesh/zero/apps/desktop/internal/connect"
	"github.com/flexdinesh/zero/apps/desktop/internal/experimental"
	"github.com/flexdinesh/zero/apps/desktop/internal/link"
	"github.com/flexdinesh/zero/apps/desktop/internal/notifier"
	"github.com/flexdinesh/zero/apps/desktop/internal/proxy"
	"github.com/flexdinesh/zero/apps/desktop/internal/viewed"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Stamped by release builds with -ldflags -X. experimentalBuild is "1" in
// development installs (scripts/install-dev.sh), which always show
// experimental features (decision 0184).
var (
	version           = "0.0.0-dev"
	commit            = ""
	experimentalBuild = ""
)

// host is the running app: the daemon, its connections, their windows, and
// what opens in them.
type host struct {
	daemon      *connect.Daemon
	connections *proxy.Connections
	store       connection.Store
	// looks remembers each connection window's background and appearance
	// (decision 0119).
	looks *appearance.Store
	// marks holds review Viewed marks by repository identity for every
	// window (decision 0188).
	marks *viewed.Store

	// mu guards windows, notifiers, and noticeTargets. Windows and notifiers are
	// one per connection, by its scheme host; noticeTargets is where a notice's
	// click goes, by its ID.
	mu      sync.Mutex
	windows map[string]*mygo.Window
	// shells holds the windows of native UI, which experimental features
	// open in place of page windows (decision 0184).
	shells        map[*mygo.Window]*shell
	notifiers     map[string]*notifier.Notifier
	noticeTargets map[string]string
	// versionNoticed holds the connection and server build pairs already told
	// about, for the app's lifetime (decision 0148).
	versionNoticed map[string]bool
	noticesDenied  atomic.Bool
	// opening serializes looking for a window and creating it, so two links to
	// one connection cannot open two windows. It is separate from mu because
	// creating a window waits for the main thread, where OnClosed takes mu.
	opening sync.Mutex
	// first holds what links ask for until a window exists.
	first firstPage
	// notify shows a failure to the user.
	notify func(message, detail string)
	// logDir holds desktop.log and its crash output; "" keeps none
	// (decision 0152).
	logDir string
	// debug logs what ZERO_LOG=debug asks for, such as the order of launch
	// events (decision 0205).
	debug bool
	// browsers coalesces the news of guest pages (decision 0184).
	browsers browserNews
	// experiments remembers the user's choice of experimental features
	// (decision 0184).
	experiments *experimental.Store
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--version" || os.Args[1] == "-v") {
		fmt.Println(versionLine())
		return
	}
	// mygo keys its instance lock, window state and named storage by the app
	// name. Preserve the unpackaged console's default name for stable builds.
	if buildidentity.Channel == "dev" {
		mygo.App.SetName(buildidentity.DisplayName())
	}
	if !mygo.App.RequestSingleInstanceLock() {
		return // the first instance handles our arguments
	}
	logs := openLog()
	resources, _ := mygo.App.Path(mygo.PathResources)
	binary, binaryErr := connect.Locate(mygo.App.IsPackaged(), resources, os.Getenv, exec.LookPath)
	app := &host{
		daemon:         connect.NewDaemon(binary, binaryErr, connect.DevFlags(os.Getenv), connect.Exec),
		windows:        map[string]*mygo.Window{},
		shells:         map[*mygo.Window]*shell{},
		notifiers:      map[string]*notifier.Notifier{},
		noticeTargets:  map[string]string{},
		versionNoticed: map[string]bool{},
		logDir:         logs,
		debug:          debugLogging(os.Getenv),
	}
	app.notify = app.showWarning
	app.browsers.announcing = map[browserTopic]bool{}
	storePath, err := connection.DefaultStorePath()
	if err != nil {
		log.Print(err)
	}
	app.store = connection.NewStore(storePath)
	// Sandbox connections run the same zero the daemon does (decision 0128).
	app.connections = proxy.NewConnections(app.daemon, app.store, binary)
	// The bundled zero is this release's, so the app's version stands for it.
	app.connections.CheckVersions(proxy.VersionCheck{
		Local: contract.RemoteInfo{Protocol: connect.Protocol, Version: version, Commit: commit},
		Warn:  app.versionNotice,
	})
	app.looks = appearance.Open(looksPath())
	app.marks = viewed.Open(userDataFile("viewed.json"))
	app.experiments = experimental.Open(userDataFile("experimental.json"))
	// The app starts in the appearance the local window had last, before
	// any page reports one.
	app.applyAppearance(proxy.Host)
	clickNotice = app.noticeClicked
	mygo.App.OnNotificationClick(app.noticeClicked)

	pages := proxy.New(app.connections)
	// Only Zero's own pages reach the daemon: a guest page's no-cors
	// requests carry no Origin to refuse (decision 0175).
	pages.Admit(func(r *http.Request) bool { return app.isAppPage(mygo.CallerPage(r.Context())) })
	if err := mygo.Protocol.Handle(proxy.Scheme, pages); err != nil {
		log.Fatal(err)
	}
	mygo.BindAs("Bridge", &bridgeService{host: app})
	startE2EDriver(app)
	mygo.App.SetMenu(app.menu())

	workingDir, _ := os.Getwd()
	// Windows and Linux pass links as arguments, handled with the rest of
	// them; macOS sends them as Apple Events.
	if runtime.GOOS == "darwin" {
		mygo.App.OnOpenURL(func(raw string) {
			app.raise()
			// AppKit delivers a launch link before the app is ready, on
			// this thread, so claiming it here comes before the first
			// window opens (decision 0205).
			if app.first.claim(raw) {
				app.debugf("link for %s claimed the first window", linkHost(raw))
				return
			}
			app.debugf("link for %s came once the first window was opening", linkHost(raw))
			go app.openLink(raw)
		})
	}
	mygo.App.OnSecondInstance(func(args []string, workingDir string) {
		app.raise()
		go app.handleArgs(args, workingDir)
	})
	mygo.App.WhenReady(func() {
		// The first page opens what the arguments ask for; ensuring the
		// daemon can take seconds, off the main thread.
		go func() {
			source := app.first.open(app.startURL(os.Args[1:], workingDir), app.linkPage, app.openWindow)
			app.debugf("first window opened from the %s", source)
		}()
	})
	mygo.App.OnQuit(pages.Close)
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}

// raise brings a window to the front for what just asked for it.
func (h *host) raise() {
	if w := h.frontWindow(); w != nil {
		w.Restore()
		w.Focus()
	}
}

// frontWindow is the focused window, else the local one, else any.
func (h *host) frontWindow() *mygo.Window {
	if focused := mygo.FocusedWindow(); focused != nil {
		return focused
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if local := h.windows[proxy.Host]; local != nil {
		return local
	}
	for _, window := range h.windows {
		return window
	}
	return nil
}

// openWindow opens the window of start's connection: a page window, or with
// experimental features on a window of native UI whose web view shows the
// page (decision 0184).
func (h *host) openWindow(start string) {
	connectionHost := hostOf(start)
	titleBarStyle := windowChrome(runtime.GOOS)
	state := h.experimental()
	background := h.looks.Get(connectionHost).WindowBackground()
	pageOptions := mygo.PageOptions{PreloadScript: preloadScript(state)}
	options := mygo.WindowOptions{
		Title:           windowTitle(connectionHost, h.connections.Label(connectionHost)),
		Width:           1200,
		Height:          800,
		MinWidth:        640,
		MinHeight:       400,
		StateKey:        windowStateKey(connectionHost),
		TitleBarStyle:   titleBarStyle,
		BackgroundColor: background,
	}
	var frame *shell
	if state.Enabled {
		frame = newShell(titleBarStyle == mygo.TitleBarHidden)
		options.Content = ui.View(frame.view)
	} else {
		options.URL = start
		options.Page = pageOptions
	}
	window := mygo.NewWindow(options)
	page := window.Page()
	if frame != nil {
		frame.window = window
		zero, err := window.NewWebView(mygo.WebViewOptions{URL: start, Page: pageOptions, BackgroundColor: background})
		if err != nil {
			window.Close()
			h.report("Could not open the window", err.Error())
			return
		}
		frame.setZero(zero)
		page = zero.Page()
		window.Invalidate()
	}
	h.mu.Lock()
	h.windows[connectionHost] = window
	if frame != nil {
		h.shells[window] = frame
	}
	h.mu.Unlock()
	window.OnClosed(func() {
		h.mu.Lock()
		current := h.windows[connectionHost] == window
		if current {
			delete(h.windows, connectionHost)
		}
		delete(h.shells, window)
		h.mu.Unlock()
		if frame != nil {
			frame.close()
		}
		if current {
			h.stopNotifier(connectionHost)
			// A sandbox's zero stops with its window.
			h.connections.Drop(connectionHost)
		}
	})
	// The window takes its page's theme color, so resizing and loading never
	// show another; a page without one gets the default (decision 0119).
	page.OnThemeColorChanged(func(c color.NRGBA, ok bool) {
		h.followThemeColor(connectionHost, window, c, ok)
	})
	window.OnFocus(func() { h.applyAppearance(connectionHost) })
	if frame != nil {
		// A page that loads anew has no Browser tab showing yet: the guest
		// hides until the tab reports its rectangle again.
		page.OnDidNavigate(func(string) { frame.hide(guestKey{}) })
		// mygo tells only a page window's page the room of the controls; each
		// load of Zero's page hears it from the app (decision 0185).
		page.OnDOMReady(func() { go frame.sendTitleBar() })
	}
	// Pages get nothing the web app does not use.
	page.SetPermissionHandler(func(mygo.PermissionRequest) bool { return false })
	page.OnWillNavigate(func(event *mygo.NavigateEvent) {
		if !h.staysInApp(connectionHost, event.URL) {
			event.PreventDefault()
		}
	})
	page.SetWindowOpenHandler(func(request mygo.WindowOpenRequest) *mygo.WindowOptions {
		h.staysInApp(connectionHost, request.URL)
		return nil
	})
	// A crashed page comes back where it was, unless it just did that.
	var reloads reloadLimiter
	page.OnRenderProcessGone(func(string) {
		if frame != nil {
			frame.hide(guestKey{})
		}
		if reloads.allow(time.Now()) {
			page.Reload()
			return
		}
		if err := page.LoadURL(proxy.OriginOf(connectionHost) + proxy.CrashedPath); err != nil {
			log.Print(err)
		}
	})
}

// windowChrome hides the native title bar on macOS only, where the page draws
// the title band under the traffic lights, which stay where mygo puts them
// (decisions 0119, 0185). Other platforms keep their native title bar.
func windowChrome(goos string) mygo.TitleBarStyle {
	if goos != "darwin" {
		return mygo.TitleBarDefault
	}
	return mygo.TitleBarHidden
}

// followsPageAppearance reports a platform whose native surfaces (menus,
// title bar, window controls) follow the page's theme's light or dark rather
// than the OS: macOS and Linux, where GTK's title bar follows it if the
// desktop draws GTK's (decisions 0119, 0185).
func followsPageAppearance(goos string) bool { return goos == "darwin" || goos == "linux" }

// followThemeColor gives window its page's theme color and remembers it for
// the next launch; a page without an opaque one gets the default.
func (h *host) followThemeColor(connectionHost string, window *mygo.Window, c color.NRGBA, ok bool) {
	background, opaque := appearance.Hex(c)
	if !ok || !opaque {
		background = appearance.DefaultBackground
	} else if err := h.looks.SetBackground(connectionHost, background); err != nil {
		log.Print(err)
	}
	if err := window.SetBackgroundColor(background); err != nil {
		log.Print(err)
	}
}

// setAppearance remembers what connectionHost's page asks native surfaces to
// follow, and applies it while that window is in front.
func (h *host) setAppearance(connectionHost string, window *mygo.Window, source string) {
	if err := h.looks.SetAppearance(connectionHost, source); err != nil {
		log.Print(err)
	}
	if focused := mygo.FocusedWindow(); focused == nil || focused == window {
		h.applyAppearance(connectionHost)
	}
}

// applyAppearance has native surfaces follow connectionHost's page. The
// appearance is the app's, so the window in front decides.
func (h *host) applyAppearance(connectionHost string) {
	if !followsPageAppearance(runtime.GOOS) {
		return
	}
	source := mygo.ThemeSource(h.looks.Get(connectionHost).Appearance)
	if source == "" {
		source = mygo.ThemeSystem
	}
	if mygo.Theme.Source() != source {
		mygo.Theme.SetSource(source)
	}
}

// looksPath is where window looks are remembered.
func looksPath() string { return userDataFile("appearance.json") }

// userDataFile is a file of the app's user data, or "" when there is none:
// what it would hold then lives in memory.
func userDataFile(name string) string {
	dir, err := mygo.App.Path(mygo.PathUserData)
	if err != nil {
		log.Print(err)
		return ""
	}
	return filepath.Join(dir, name)
}

// experimental is whether experimental features show now (decision 0184).
func (h *host) experimental() experimental.State {
	return experimental.Resolve(experimentalBuild, os.Getenv(experimental.Env), h.experiments.Enabled())
}

// setExperimental remembers the user's choice and answers the state that
// results. Windows are built for one state, so a change reopens them where
// they were.
func (h *host) setExperimental(enabled bool) experimental.State {
	before := h.experimental()
	if err := h.experiments.Set(enabled); err != nil {
		log.Print(err)
	}
	after := h.experimental()
	if after.Enabled != before.Enabled {
		// The menu is built for the kind of window, too.
		mygo.App.SetMenu(h.menu())
		go h.reopenWindows()
	}
	return after
}

// reopenWindows replaces each connection's window with a new one on the page
// it showed. The new window opens first: the app never has none.
func (h *host) reopenWindows() {
	h.opening.Lock()
	defer h.opening.Unlock()
	h.mu.Lock()
	open := make(map[string]*mygo.Window, len(h.windows))
	for connectionHost, window := range h.windows {
		open[connectionHost] = window
	}
	h.mu.Unlock()
	for connectionHost, window := range open {
		target := h.page(window).URL()
		if hostOf(target) != connectionHost {
			target = proxy.OriginOf(connectionHost) + "/"
		}
		h.openWindow(target)
		window.Close()
	}
}

// page is a window's page of the app: the window's own, or its web view's in
// a window of native UI. A window that closed has none.
func (h *host) page(window *mygo.Window) *mygo.Page {
	if frame := h.shellOf(window); frame != nil {
		if zero := frame.zeroView(); zero != nil {
			return zero.Page()
		}
		return nil
	}
	return window.Page()
}

// shellOf is window's shell, nil for a page window.
func (h *host) shellOf(window *mygo.Window) *shell {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.shells[window]
}

// windowStateKey keeps "main" for the local window: its remembered bounds
// predate connections.
func windowStateKey(connectionHost string) string {
	if connectionHost == proxy.Host {
		return "main"
	}
	return "connection-" + connectionHost
}

func windowTitle(connectionHost, label string) string {
	displayName := buildidentity.DisplayName()
	if connectionHost == proxy.Host || label == "" {
		return displayName
	}
	return displayName + ": " + label
}

// hostOf is a page URL's connection.
func hostOf(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	return u.Host
}

// staysInApp reports navigation a connection's page may do on its own: its
// origin. The app's other links route to their own windows; http(s) and mailto
// open outside, and so does macOS's privacy settings link from the local
// window, whose daemon reads this computer's files (decision 0146); the rest
// is denied (decision 0067).
func (h *host) staysInApp(connectionHost, raw string) bool {
	u, err := url.Parse(raw)
	if err != nil {
		return false
	}
	switch u.Scheme {
	case proxy.Scheme:
		if u.Host == connectionHost {
			return true
		}
		if h.connections.Known(u.Host) {
			go h.load(raw)
		}
	case buildidentity.Name():
		go h.openLink(raw)
	case "http", "https", "mailto":
		go func() { _ = mygo.Shell.OpenExternal(raw) }()
	case "x-apple.systempreferences":
		if connectionHost == proxy.Host && runtime.GOOS == "darwin" {
			go func() { _ = mygo.Shell.OpenExternal(raw) }()
		}
	}
	return false
}

// startURL resolves a launch's arguments into the first page.
func (h *host) startURL(args []string, workingDir string) string {
	start := proxy.Origin + "/"
	request, err := link.FromArgs(buildidentity.Name(), args, workingDir)
	if err != nil {
		h.report("Not a "+buildidentity.Name()+" link.", err.Error())
		return start
	}
	if request.Link != nil {
		if !h.connections.Known(request.Link.Connection) {
			h.reportNotPaired()
			return start
		}
		return appURL(*request.Link)
	}
	if request.Path != "" {
		landing, err := h.openFolder(request.Path)
		if err == nil {
			return landing
		}
		h.report("Could not open folder", request.Path+": "+err.Error())
	}
	return start
}

func (h *host) handleArgs(args []string, workingDir string) {
	request, err := link.FromArgs(buildidentity.Name(), args, workingDir)
	if err != nil {
		h.report("Not a "+buildidentity.Name()+" link.", err.Error())
		return
	}
	switch {
	case request.Link != nil:
		h.loadLink(*request.Link)
	case request.Path != "":
		h.openAndLoad(request.Path)
	}
}

func (h *host) openLink(raw string) {
	if page, ok := h.linkPage(raw); ok {
		h.load(page)
	}
}

// linkPage resolves a link into its page, reporting one that is not a link
// or names a connection this computer has not saved.
func (h *host) linkPage(raw string) (string, bool) {
	target, err := link.Parse(buildidentity.Name(), raw)
	if err != nil {
		h.report("Not a "+buildidentity.Name()+" link.", raw)
		return "", false
	}
	if !h.connections.Known(target.Connection) {
		h.reportNotPaired()
		return "", false
	}
	return appURL(target), true
}

// linkHost names a link's connection for the log, never its path or query,
// which can name the user's folders.
func linkHost(raw string) string {
	target, err := link.Parse(buildidentity.Name(), raw)
	if err != nil {
		return "an invalid link"
	}
	return target.Connection
}

// loadLink opens a link in its connection's window; a connection this computer
// has not saved opens nothing.
func (h *host) loadLink(target link.Target) {
	if !h.connections.Known(target.Connection) {
		h.reportNotPaired()
		return
	}
	h.load(appURL(target))
}

func (h *host) reportNotPaired() {
	h.report("This computer has no such zero connection", proxy.NotPairedDetail())
}

func (h *host) openAndLoad(folder string) {
	landing, err := h.openFolder(folder)
	if err != nil {
		h.report("Could not open folder", folder+": "+err.Error())
		return
	}
	h.load(landing)
}

// openFolder serves folder through /_daemon/open, adding a root as
// `zero [path]` does, and returns its project's landing page.
func (h *host) openFolder(folder string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), connect.EnsureTimeout+15*time.Second)
	defer cancel()
	var opened contract.DaemonOpenResult
	err := h.daemon.Do(ctx, func(daemon client.Client) (err error) {
		opened, err = daemon.DaemonOpen(ctx, folder)
		return err
	})
	if err != nil {
		return "", err
	}
	query := url.Values{"project": {opened.Project}}
	return proxy.Origin + "/?" + query.Encode(), nil
}

// load shows target in its connection's window, opening one if none is open.
// Connecting again only brings the window forward: what it shows stays.
func (h *host) load(target string) {
	if h.first.request(target) {
		return
	}
	h.opening.Lock()
	defer h.opening.Unlock()
	h.mu.Lock()
	window := h.windows[hostOf(target)]
	h.mu.Unlock()
	if window == nil {
		h.openWindow(target)
		return
	}
	window.Restore()
	window.Focus()
	if onlyNamesConnection(target) {
		return
	}
	if err := h.page(window).LoadURL(target); err != nil {
		log.Print(err)
	}
}

// onlyNamesConnection reports a link that asks for no page in particular.
func onlyNamesConnection(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && (u.Path == "" || u.Path == "/") && u.RawQuery == "" && u.Fragment == ""
}

// report tells the user something failed without blocking anything.
func (h *host) report(message, detail string) {
	log.Printf("%s: %s", message, detail)
	h.notify(message, detail)
}

func (h *host) showWarning(message, detail string) {
	go func() {
		_, _ = mygo.Dialog.Message(mygo.MessageOptions{Parent: h.frontWindow(), Type: mygo.MessageWarning, Message: message, Detail: detail})
	}()
}

// appURL is a link's page on its connection's origin.
func appURL(target link.Target) string {
	return proxy.OriginOf(target.Connection) + target.AppPath()
}

func versionLine() string {
	return strings.TrimSpace(buildidentity.Name() + "-app " + version + " " + commit)
}
