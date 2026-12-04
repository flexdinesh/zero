package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"runtime"

	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/desktopapp"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/pkg/buildidentity"
)

// appDeps are the effects bare zero uses to open the desktop app; tests
// replace them.
type appDeps struct {
	goos      string
	getenv    func(string) string
	socket    string // "" uses daemon.DefaultSocket()
	installed func(context.Context) (bool, error)
	openApp   func(context.Context, string) error
	ensure    func(context.Context, daemonOptions) (daemon.Status, bool, error)
	openRoot  func(ctx context.Context, socket, path string, readOnly bool) (daemon.OpenResult, error)
	browser   runner
	terminal  func(io.Writer) bool
	remote    func(context.Context, options, io.Writer, io.Writer) error
	checkouts repoLookup
}

func (d appDeps) daemonRoots() daemonRootsDeps {
	return daemonRootsDeps{socket: d.socket, ensure: d.ensure, openRoot: d.openRoot}
}

func defaultAppDeps() appDeps {
	return appDeps{
		goos:      runtime.GOOS,
		getenv:    os.Getenv,
		installed: desktopapp.Installed,
		openApp:   desktopapp.Open,
		ensure:    ensureAppDaemon,
		openRoot:  openDaemonRoot,
		browser:   run,
		terminal:  isTerminal,
		remote:    runRemote,
		checkouts: daemonCheckouts,
	}
}

// launch is what bare zero does.
type launch int

const (
	launchDesktop launch = iota
	launchBrowser
	launchRemote
	launchNoUI
)

// chooseLaunch decides from the flags and the machine. An explicit address
// asks for a server; a machine with no UI gets advice, never an open port.
func chooseLaunch(opts options, goos string, getenv func(string) string) launch {
	switch {
	case opts.remote || opts.tailscale:
		return launchRemote
	case opts.hostSet || opts.portSet:
		return launchBrowser
	case noUI(goos, getenv):
		return launchNoUI
	case goos != "darwin" && goos != "linux":
		return launchBrowser
	default:
		return launchDesktop
	}
}

// errNoUI is bare zero on a machine with no UI (decision 0098).
var errNoUI = errors.New("no display here; run `" + buildidentity.Name() + " <path> --remote` to open this machine's files from your computer")

// errNoPath is browser mode without a folder: it cannot open one from the
// page, so it serves nothing implicitly (decision 0191).
var errNoPath = errors.New("pass a folder to serve, as in `" + buildidentity.Name() + " browser .`")

// runApp opens the paths in the desktop app through the daemon, falling back
// to browser mode with a notice when the app or daemon is unavailable.
func runApp(ctx context.Context, opts options, stdin io.Reader, stdout, stderr io.Writer) error {
	return openInApp(ctx, opts, stdin, stdout, stderr, defaultAppDeps())
}

func openInApp(ctx context.Context, opts options, stdin io.Reader, stdout, stderr io.Writer, deps appDeps) error {
	serveInBrowser := func() error { return deps.browser(ctx, opts, stdin, stdout, stderr) }
	fallback := func(notice, hint string) error {
		// Browser mode serves only a folder it was given (decision 0191).
		if len(opts.paths) == 0 && opts.repo == "" {
			_, _ = fmt.Fprintf(stderr, "%s\n", notice)
			_, _ = io.WriteString(stderr, hint)
			return opts.cliName.explainError(errNoPath)
		}
		_, _ = fmt.Fprintf(stderr, "%s; serving in browser mode\n", notice)
		_, _ = io.WriteString(stderr, hint)
		return serveInBrowser()
	}

	switch chooseLaunch(opts, deps.goos, deps.getenv) {
	case launchRemote:
		opts, err := withRepoPath(ctx, opts, deps.checkouts)
		if err != nil {
			return err
		}
		return deps.remote(ctx, opts, stdout, stderr)
	case launchBrowser:
		return serveInBrowser()
	case launchNoUI:
		return opts.cliName.explainError(errNoUI)
	case launchDesktop:
	}

	// --repo opens no folder: the page finds the daemon's checkout of the
	// identity, or asks (decision 0188).
	var roots []string
	if opts.repo == "" {
		var err error
		if roots, err = validateRoots(opts.paths, opts.scanDepth, opts.scanDepthSet); err != nil {
			return err
		}
	}

	hint := opts.cliName.installHint(deps.goos)
	if deps.goos == "linux" {
		installed, err := deps.installed(ctx)
		if err != nil {
			return fallback(fmt.Sprintf("could not detect the Zero app (%v)", err), hint)
		}
		if !installed {
			return fallback(desktopapp.ErrNotInstalled.Error(), hint)
		}
	}

	rootsDeps := deps.daemonRoots()
	rootsDeps.cliName = opts.cliName
	rootsDeps.readOnly = opts.readOnly
	project, err := openDaemonRoots(ctx, roots, opts.depth, opts.scanDepth, opts.scanDepthSet, rootsDeps, stderr)
	if err != nil {
		return fallback(err.Error(), "")
	}

	// Without a path the app opens on the daemon's folders and asks which
	// (decision 0191).
	target := desktopLink("local")
	if project != "" {
		target = withRepo(target+"?"+url.Values{"project": {project}}.Encode(), project)
	}
	if opts.repo != "" {
		project = opts.repo
		target = desktopLink("local") + "?" + url.Values{"repo": {opts.repo}}.Encode()
	}
	link := hyperlink(target, deps.terminal(stdout) && deps.getenv("TERM") != "dumb")
	if opts.noOpen {
		_, _ = fmt.Fprintln(stdout, link)
		return nil
	}
	if err := deps.openApp(ctx, target); err != nil {
		if errors.Is(err, desktopapp.ErrNotInstalled) {
			return fallback(desktopapp.ErrNotInstalled.Error(), hint)
		}
		return fallback(fmt.Sprintf("could not open the Zero app (%v)", err), hint)
	}
	if project == "" {
		_, _ = fmt.Fprintf(stdout, "opened %s\ndesktop: %s\n", buildidentity.Name(), link)
		return nil
	}
	_, _ = fmt.Fprintf(stdout, "opened %s in %s\ndesktop: %s\n", project, buildidentity.Name(), link)
	return nil
}

// desktopLink opens a host (local or a saved connection) in this installation.
func desktopLink(host string) string { return buildidentity.Name() + "://" + host + "/" }

// ensureAppDaemon starts the daemon unless it runs, as `zero daemon ensure`
// does.
func ensureAppDaemon(ctx context.Context, opts daemonOptions) (daemon.Status, bool, error) {
	if err := daemonSupported(); err != nil {
		return daemon.Status{}, false, err
	}
	ctx, cancel := context.WithTimeout(ctx, daemonTimeout)
	defer cancel()
	return daemon.Ensure(ctx, opts.socket, startDaemon(opts))
}

func openDaemonRoot(ctx context.Context, socket, path string, readOnly bool) (daemon.OpenResult, error) {
	return daemon.NewClient(socket).Open(ctx, path, readOnly)
}

// validateRoots checks paths and discovery as browser mode does. No paths
// is no roots: the daemon serves what it already has.
func validateRoots(paths []string, scanDepth int, scanDepthSet bool) ([]string, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	rootSet, err := projects.NewRootSet(paths)
	if err != nil {
		return nil, err
	}
	roots := rootSet.List()
	// NewRootSet rejected missing roots; an unreadable root still fails.
	if discovery := projects.Discover(roots, scanDepth, projects.BroadDepth(scanDepth, scanDepthSet)); len(discovery.Skipped) > 0 {
		return nil, discovery.Skipped[0].Err
	}
	return roots, nil
}

// daemonRootsDeps are the daemon effects bare zero uses.
type daemonRootsDeps struct {
	cliName  cliName
	socket   string // "" uses daemon.DefaultSocket()
	ensure   func(context.Context, daemonOptions) (daemon.Status, bool, error)
	openRoot func(ctx context.Context, socket, path string, readOnly bool) (daemon.OpenResult, error)
	// readOnly opens each root read-only, and without it editable
	// (--read-only, decision 0196).
	readOnly bool
}

// openDaemonRoots ensures the daemon and opens each root in it, returning
// the first root's project. Its errors read as notices. depth and scanDepth
// (explicit when scanDepthSet) apply to a daemon it starts; a running one
// with others gets a warning.
func openDaemonRoots(ctx context.Context, roots []string, depth, scanDepth int, scanDepthSet bool, deps daemonRootsDeps, stderr io.Writer) (string, error) {
	socket := deps.socket
	if socket == "" {
		var err error
		if socket, err = daemon.DefaultSocket(); err != nil {
			return "", fmt.Errorf("zero daemon is unavailable (%w)", err)
		}
	}
	status, started, err := deps.ensure(ctx, daemonOptions{socket: socket, depth: depth, scanDepth: scanDepth, scanDepthSet: scanDepthSet, idleExit: daemon.DefaultIdleExit})
	var mismatch *daemon.ProtocolMismatchError
	if errors.As(err, &mismatch) {
		return "", deps.cliName.explainError(err)
	}
	if err != nil {
		return "", fmt.Errorf("zero daemon is unavailable (%w; see %s.log)", err, socket)
	}
	if !started && (status.Depth != depth || status.ScanDepth != scanDepth) {
		_, _ = fmt.Fprintf(stderr, "zero daemon runs with --depth %d --scan-depth %d; stop it with `%s daemon stop` to use --depth %d --scan-depth %d\n",
			status.Depth, status.ScanDepth, deps.cliName, depth, scanDepth)
	}

	openCtx, cancel := context.WithTimeout(ctx, daemonTimeout)
	defer cancel()
	project := ""
	for _, root := range roots {
		result, err := deps.openRoot(openCtx, socket, root, deps.readOnly)
		if err != nil {
			return "", fmt.Errorf("zero daemon could not open %s (%w)", root, err)
		}
		if project == "" {
			project = result.Project
		}
	}
	return project, nil
}
