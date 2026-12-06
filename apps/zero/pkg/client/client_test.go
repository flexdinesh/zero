package client_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/lsp"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/remote"
	"github.com/flexdinesh/zero/internal/stdio"
	"github.com/flexdinesh/zero/internal/watch"
	"github.com/flexdinesh/zero/internal/web"
	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/client/inprocess"
	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
)

// transport is one way to reach the same served roots.
type transport struct {
	name   string
	client client.Client
	daemon bool
}

// fixture serves one root through every transport: TCP to the web app, TLS
// as a remote server, a command's standard input and output, a Unix socket to
// the daemon's control API before it, and in process.
type fixture struct {
	root       string
	roots      *projects.RootSet
	transports []transport
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	root := t.TempDir()
	for name, content := range map[string]string{
		"README.md":      "# Hello\n",
		"data.json":      `{"b":1,"a":[1,2]}`,
		"broken.json":    `{"b":`,
		"notes/today.md": "today\n",
		"code/main.go":   "package main\n",
		"assets/dot.png": "\x89PNG\r\n\x1a\nfake",
		"assets/dot.svg": `<svg xmlns="http://www.w3.org/2000/svg"/>`,
	} {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return serveFixture(t, root)
}

// serveFixture serves root through every transport.
func serveFixture(t *testing.T, root string) fixture {
	t.Helper()
	return serveFixtureWith(t, root, nil)
}

// serveFixtureWith serves root through every transport with servers as its
// language servers; nil uses the built-in ones.
func serveFixtureWith(t *testing.T, root string, servers *lsp.Manager) fixture {
	t.Helper()
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	roots, err := projects.NewRootSet([]string{root})
	if err != nil {
		t.Fatal(err)
	}
	options := watch.DefaultOptions()
	options.Debounce = 30 * time.Millisecond
	options.MaxWait = 200 * time.Millisecond
	webApp, err := web.New(web.Config{Roots: roots, Depth: 5, LanguageServers: servers, LiveUpdates: watch.NewHub(options), WalkthroughDirectory: t.TempDir(), FeedbackDirectory: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	control := daemon.NewController(daemon.ControllerConfig{
		Roots:    daemon.NewRoots(roots, nil, filepath.Join(t.TempDir(), "roots.json")),
		Status:   daemon.Status{Protocol: daemon.ProtocolVersion, Version: "test", PID: 1, Socket: "test.sock", Depth: 5, IdleExit: "0s", StartedAt: time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)},
		Done:     done,
		Notices:  webApp.Application().Walkthroughs,
		Feedback: webApp.Application().Feedback,
	})

	// The TCP listener is loopback and the socket is the daemon's: both
	// share the project's host (decision 0176).
	tcp := httptest.NewServer(web.Local(webApp))
	dir, err := os.MkdirTemp("", "zero-client-")
	if err != nil {
		t.Fatal(err)
	}
	socket := filepath.Join(dir, "daemon.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	unix := &http.Server{Handler: control.Handler(web.Local(webApp))}
	go func() { _ = unix.Serve(listener) }()
	identity, err := remote.LoadOrCreateIdentity(filepath.Join(dir, "identity.json"))
	if err != nil {
		t.Fatal(err)
	}
	secure := httptest.NewUnstartedServer(remote.Authenticate(identity.Credential.TokenText(), contract.RemoteInfo{Protocol: 1, Version: "test", Name: "test"}, remote.Compress(webApp)))
	secure.TLS = identity.TLSConfig()
	secure.EnableHTTP2 = true
	secure.StartTLS()
	securePort, err := remote.Port(secure.Listener)
	if err != nil {
		t.Fatal(err)
	}
	relaySocket := filepath.Join(dir, "relay.sock")
	stopRelay := serveStdioRelay(t, relaySocket, webApp)
	t.Cleanup(func() {
		// Streams end first, as zero's shutdown does.
		close(done)
		webApp.StopLiveUpdates()
		stopRelay()
		tcp.Close()
		secure.Close()
		_ = unix.Close()
		webApp.Close()
		_ = os.RemoveAll(dir)
	})
	return fixture{root: root, roots: roots, transports: []transport{
		{name: "tcp", client: client.NewTCP(tcp.URL)},
		{name: "remote", client: client.NewEndpoint(connection.TLS{Hosts: []string{"127.0.0.1"}, Port: securePort, Credential: identity.Credential})},
		{name: "exec", client: client.NewEndpoint(connection.Exec{Argv: []string{os.Args[0]}, Env: append(os.Environ(), relayEnv+"="+relaySocket)})},
		{name: "unix", client: client.NewUnix(socket), daemon: true},
		{name: "in-process", client: inprocess.New(webApp.Application(), control), daemon: true},
	}}
}

// relayEnv makes the test binary the exec transport's command: it relays its
// standard input and output to the Unix socket the variable names.
const relayEnv = "ZERO_CLIENT_TEST_RELAY"

// serveStdioRelay serves handler over the stdio wire to each connection on
// socket, as `zero serve-stdio` does on its standard input and output. stop
// ends every connection, so each relay, and the command, exits.
func serveStdioRelay(t *testing.T, socket string, handler http.Handler) (stop func()) {
	t.Helper()
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	var served sync.WaitGroup
	served.Go(func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			served.Go(func() {
				_ = stdio.Serve(ctx, conn, handler, contract.RemoteInfo{Protocol: 1, Version: "test", Name: "test"})
			})
		}
	})
	return func() {
		_ = listener.Close()
		cancel()
		served.Wait()
	}
}

// relay copies standard input to socket and socket to standard output until
// either ends.
func relay(socket string) {
	conn, err := net.Dial("unix", socket)
	if err != nil {
		_, _ = fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	ended := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(conn, os.Stdin)
		ended <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(os.Stdout, conn)
		ended <- struct{}{}
	}()
	<-ended
}

// outcome is a call's result and error, comparable across transports.
type outcome struct {
	Value any
	Err   error
}

func result[T any](value T, err error) outcome {
	return outcome{Value: value, Err: err}
}

// same runs call on every transport and requires identical outcomes, then
// returns the first.
func (f fixture) same(t *testing.T, name string, call func(client.Client) outcome) outcome {
	t.Helper()
	var first outcome
	for i, transport := range f.transports {
		got := call(transport.client)
		if i == 0 {
			first = got
			continue
		}
		if !reflect.DeepEqual(got, first) {
			t.Errorf("%s over %s = %+v, want %+v (over %s)", name, transport.name, got, first, f.transports[0].name)
		}
	}
	return first
}

func kindOf(err error) contract.ErrorKind {
	var failure *client.Error
	if errors.As(err, &failure) {
		return failure.Kind
	}
	return ""
}

func TestDataAPIParityAcrossTransports(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()

	// Place is the one transport-dependent field: the listener decides
	// (decision 0187). TLS and stdio are remote; the rest share the host.
	for _, transport := range f.transports {
		want := contract.PlaceLocal
		if transport.name == "remote" || transport.name == "exec" {
			want = contract.PlaceRemote
		}
		if listed, err := transport.client.Projects(ctx); err != nil || listed.Place != want {
			t.Errorf("Projects over %s place = %q, %v; want %q", transport.name, listed.Place, err, want)
		}
	}
	projectsOutcome := f.same(t, "Projects", func(c client.Client) outcome {
		listed, err := c.Projects(ctx)
		listed.Place = ""
		return result(listed, err)
	})
	if listed, ok := projectsOutcome.Value.(contract.ProjectsResponse); !ok || projectsOutcome.Err != nil || len(listed.Projects) == 0 || listed.Projects[0].ID != f.root {
		t.Fatalf("Projects = %+v", projectsOutcome)
	}
	f.same(t, "Directories", func(c client.Client) outcome { return result(c.Directories(ctx, f.root)) })
	outside := f.same(t, "Directories outside", func(c client.Client) outcome { return result(c.Directories(ctx, filepath.Dir(f.root))) })
	if kindOf(outside.Err) != contract.KindInvalid {
		t.Errorf("Directories outside the roots error = %v, want invalid", outside.Err)
	}
	// This server serves a fixed set of folders (no RootControl).
	for name, call := range map[string]func(client.Client) outcome{
		"OpenRoot":   func(c client.Client) outcome { return result(c.OpenRoot(ctx, filepath.Dir(f.root))) },
		"RemoveRoot": func(c client.Client) outcome { return result(c.RemoveRoot(ctx, f.root)) },
	} {
		got := f.same(t, name, call)
		var failure *client.Error
		if !errors.As(got.Err, &failure) || failure.Kind != contract.KindUnavailable || failure.Code != contract.CodeRootsUnmanaged {
			t.Errorf("%s error = %v, want unavailable %s", name, got.Err, contract.CodeRootsUnmanaged)
		}
	}

	pages := []struct {
		name    string
		request contract.PageRequest
		kind    contract.ErrorKind
	}{
		{"tree", contract.PageRequest{Project: f.root}, ""},
		{"document", contract.PageRequest{Project: f.root, Path: "README.md", Required: true}, ""},
		{"nested", contract.PageRequest{Project: f.root, Path: "notes/today.md", Required: true}, ""},
		{"missing file", contract.PageRequest{Project: f.root, Path: "gone.md", Required: true}, contract.KindNotFound},
		{"no file", contract.PageRequest{Project: f.root, Required: true}, contract.KindInvalid},
		{"no project", contract.PageRequest{}, contract.KindInvalid},
		{"missing project", contract.PageRequest{Project: filepath.Join(f.root, "gone")}, contract.KindNotFound},
		{"bad commit", contract.PageRequest{Project: f.root, Path: "README.md", At: "HEAD"}, contract.KindInvalid},
	}
	for _, page := range pages {
		got := f.same(t, "Page "+page.name, func(c client.Client) outcome { return result(c.Page(ctx, page.request)) })
		if kindOf(got.Err) != page.kind {
			t.Errorf("Page %s error = %v, want kind %q", page.name, got.Err, page.kind)
		}
		data, ok := got.Value.(contract.PageData)
		if !ok || (got.Err != nil && data.Error != got.Err.Error()) {
			t.Errorf("Page %s = %+v, want the error in the page", page.name, got)
		}
	}

	trees := []struct {
		name    string
		request contract.TreeRequest
		kind    contract.ErrorKind
	}{
		{"tree", contract.TreeRequest{Project: f.root}, ""},
		{"no project", contract.TreeRequest{}, contract.KindInvalid},
		{"missing project", contract.TreeRequest{Project: filepath.Join(f.root, "gone")}, contract.KindNotFound},
	}
	for _, tree := range trees {
		got := f.same(t, "Tree "+tree.name, func(c client.Client) outcome { return result(c.Tree(ctx, tree.request)) })
		if kindOf(got.Err) != tree.kind {
			t.Errorf("Tree %s error = %v, want kind %q", tree.name, got.Err, tree.kind)
		}
		data, ok := got.Value.(contract.TreeData)
		if !ok || (got.Err != nil && data.Error != got.Err.Error()) || (got.Err == nil && data.FileCount == 0) {
			t.Errorf("Tree %s = %+v, want the files, or the error in the tree", tree.name, got)
		}
	}

	formats := []struct {
		path string
		kind contract.ErrorKind
	}{
		{"data.json", ""},
		{"broken.json", contract.KindUnprocessable},
		{"README.md", contract.KindInvalid},
		{"gone.json", contract.KindNotFound},
	}
	for _, format := range formats {
		got := f.same(t, "Format "+format.path, func(c client.Client) outcome {
			return result(c.Format(ctx, contract.FormatRequest{Project: f.root, Path: format.path}))
		})
		if kindOf(got.Err) != format.kind {
			t.Errorf("Format %s error = %v, want kind %q", format.path, got.Err, format.kind)
		}
	}

	search := f.same(t, "SearchDocuments", func(c client.Client) outcome { return result(c.SearchDocuments(ctx, f.root)) })
	if documents, ok := search.Value.(contract.SearchDocumentsResponse); !ok || len(documents.Documents) != 6 {
		t.Errorf("SearchDocuments = %+v, want 6 documents", search)
	}
	f.same(t, "SearchDocuments without a project", func(c client.Client) outcome { return result(c.SearchDocuments(ctx, "")) })

	images := []struct {
		name, project, path, mediaType string
		kind                           contract.ErrorKind
	}{
		{"png", f.root, "assets/dot.png", "image/png", ""},
		{"svg", f.root, "assets/dot.svg", "image/svg+xml", ""},
		{"text", f.root, "README.md", "", contract.KindNotFound},
		{"missing", f.root, "assets/gone.png", "", contract.KindNotFound},
		{"escape", f.root, "../dot.png", "", contract.KindNotFound},
		{"no project", "", "assets/dot.png", "", contract.KindNotFound},
	}
	for _, image := range images {
		got := f.same(t, "Image "+image.name, func(c client.Client) outcome {
			return result(c.Image(ctx, contract.ImageRequest{Project: image.project, Path: image.path}))
		})
		read, ok := got.Value.(contract.Image)
		if kindOf(got.Err) != image.kind || !ok || read.MediaType != image.mediaType || (image.kind == "") != (len(read.Content) > 0) {
			t.Errorf("Image %s = %+v, want %q, kind %q", image.name, got, image.mediaType, image.kind)
		}
	}
}

// TestMetricsOnEveryTransport samples the process on each transport; the
// values move between samples, so only their shape is compared.
// A broad folder's tree reads only its top level, its folders when opened,
// and everything once a client lifts the budget; its page says it is broad
// (decisions 0194, 0206).
func TestBroadTreeParityAcrossTransports(t *testing.T) {
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{"notes.md": "notes\n", "docs/guide.md": "guide\n", "work/deep/x.md": "x\n"} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(home, name)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(home, name), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("HOME", home)
	f := serveFixture(t, home)
	ctx := context.Background()

	top := f.same(t, "Tree of a broad folder", func(c client.Client) outcome {
		return result(c.Tree(ctx, contract.TreeRequest{Project: f.root}))
	})
	want := contract.TreeData{
		Project: f.root,
		Tree: []contract.TreeNode{
			{Name: "docs", Path: "docs", IsDir: true, Unread: true, Children: []contract.TreeNode{}},
			{Name: "work", Path: "work", IsDir: true, Unread: true, Children: []contract.TreeNode{}},
			{FileType: "markdown", Name: "notes.md", Path: "notes.md", Children: []contract.TreeNode{}},
		},
		FileCount: 1, UnreadFolders: []string{"docs", "work"}, UnreadCount: 2, Budget: app.DefaultTreeBudget, Warnings: []string{},
	}
	if data, ok := top.Value.(contract.TreeData); !ok || top.Err != nil || !reflect.DeepEqual(data, want) {
		t.Errorf("Tree of a broad folder = %+v, want %+v", top, want)
	}
	folder := f.same(t, "Tree of a broad folder's folder", func(c client.Client) outcome {
		return result(c.Tree(ctx, contract.TreeRequest{Project: f.root, Path: "docs"}))
	})
	if data, ok := folder.Value.(contract.TreeData); !ok || folder.Err != nil || data.Path != "docs" || len(data.Tree) != 1 || data.Tree[0].Path != "docs/guide.md" || data.FileCount != 2 || !reflect.DeepEqual(data.UnreadFolders, []string{"work"}) {
		t.Errorf("Tree of docs = %+v, want guide.md and the project's two files", folder)
	}
	scanned := f.same(t, "Tree of a broad folder with the budget lifted", func(c client.Client) outcome {
		return result(c.Tree(ctx, contract.TreeRequest{Project: f.root, All: true}))
	})
	if data, ok := scanned.Value.(contract.TreeData); !ok || scanned.Err != nil || !data.All || data.FileCount != 3 || data.UnreadCount != 0 {
		t.Errorf("Tree with the budget lifted = %+v, want all three files", scanned)
	}
	page := f.same(t, "Page of a broad folder", func(c client.Client) outcome {
		return result(c.Page(ctx, contract.PageRequest{Project: f.root}))
	})
	if data, ok := page.Value.(contract.PageData); !ok || page.Err != nil || !data.Broad {
		t.Errorf("Page of a broad folder = %+v, want broad", page)
	}
	// A document in a broad folder still reads.
	document := f.same(t, "Page in a broad folder", func(c client.Client) outcome {
		return result(c.Page(ctx, contract.PageRequest{Project: f.root, Path: "notes.md"}))
	})
	if data, ok := document.Value.(contract.PageData); !ok || document.Err != nil || !data.Broad || data.Source != "notes\n" {
		t.Errorf("Page in a broad folder = %+v, want notes.md", document)
	}
}

func TestMetricsOnEveryTransport(t *testing.T) {
	f := newFixture(t)
	for _, transport := range f.transports {
		metrics, err := transport.client.Metrics(context.Background())
		if err != nil || metrics.MemoryBytes == 0 || (metrics.MemorySource != contract.MemoryRSS && metrics.MemorySource != contract.MemoryGo) || metrics.Goroutines < 1 {
			t.Errorf("Metrics over %s = %+v, %v", transport.name, metrics, err)
		}
	}
}

// TestDiagnosticsOnEveryTransport reports the same server on each
// transport; uptime moves between reports, so it is left out.
func TestDiagnosticsOnEveryTransport(t *testing.T) {
	f := newFixture(t)
	var first contract.Diagnostics
	for i, transport := range f.transports {
		report, err := transport.client.Diagnostics(context.Background())
		if err != nil {
			t.Fatalf("Diagnostics over %s: %v", transport.name, err)
		}
		report.UptimeSeconds = 0
		if report.Mode != contract.DiagnosticsBrowser || report.Version == "" || report.Roots < 1 || report.LogLines == nil || report.CrashLines == nil {
			t.Errorf("Diagnostics over %s = %+v", transport.name, report)
		}
		if i == 0 {
			first = report
		} else if !reflect.DeepEqual(report, first) {
			t.Errorf("Diagnostics over %s = %+v, want %+v", transport.name, report, first)
		}
	}
}

func TestEventsParityAcrossTransports(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()

	invalid := f.same(t, "Events invalid lease", func(c client.Client) outcome {
		stream, err := c.Events(ctx, contract.EventsRequest{Project: f.root, Lease: "forever"})
		return outcome{Value: stream == nil, Err: err}
	})
	var failure *client.Error
	if !errors.As(invalid.Err, &failure) || failure.Kind != contract.KindInvalid || failure.Code != contract.CodeInvalidLease {
		t.Errorf("Events invalid lease error = %v, want invalid %s", invalid.Err, contract.CodeInvalidLease)
	}

	for _, transport := range f.transports {
		t.Run(transport.name, func(t *testing.T) {
			stream, err := transport.client.Events(ctx, contract.EventsRequest{Project: f.root})
			if err != nil {
				t.Fatal(err)
			}
			defer stream.Close()
			status, err := stream.Next()
			if err != nil || status.Name != contract.EventStatus || status.Status == nil || status.Status.Mode != string(watch.ModeWatching) {
				t.Fatalf("first event = %+v, %v; want status watching", status, err)
			}
			name := transport.name + ".md"
			if err := os.WriteFile(filepath.Join(f.root, name), []byte("new\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			for {
				event, err := stream.Next()
				if err != nil {
					t.Fatal(err)
				}
				if event.Name == contract.EventChange && event.Change != nil && containsString(event.Change.Paths, name) {
					break
				}
			}
			// A walkthrough published for the project reaches its streams, at
			// either lease.
			watched, err := transport.client.Events(ctx, contract.EventsRequest{Project: f.root, Lease: "watched"})
			if err != nil {
				t.Fatal(err)
			}
			defer watched.Close()
			id := "live" + strings.ReplaceAll(transport.name, "-", "")
			if _, err := transport.client.PublishWalkthrough(ctx, contract.WalkthroughDraft{Project: f.root, ID: id, Title: "Tour", Summary: "Start.", Steps: []contract.WalkthroughDraftStep{{Title: "Intro", Body: "Hello."}}}); err != nil {
				t.Fatal(err)
			}
			defer func() { _ = transport.client.DeleteWalkthrough(ctx, f.root, id) }()
			want := contract.WalkthroughEvent{Project: f.root, ID: id, Title: "Tour", Created: true}
			for _, following := range []*client.Stream[contract.Event]{stream, watched} {
				for {
					event, err := following.Next()
					if err != nil {
						t.Fatal(err)
					}
					if event.Name == contract.EventWalkthrough {
						if event.Walkthrough == nil || *event.Walkthrough != want {
							t.Errorf("walkthrough event = %+v, want %+v", event.Walkthrough, want)
						}
						break
					}
				}
			}
			stream.Close()
			if _, err := stream.Next(); err == nil {
				t.Error("Next after Close succeeded")
			}
		})
	}
}

func containsString(values []string, want string) bool {
	for _, value := range values {
		if value == want {
			return true
		}
	}
	return false
}

func TestDaemonCallsParityAcrossTransports(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	var daemons fixture
	for _, transport := range f.transports {
		if transport.daemon {
			daemons.transports = append(daemons.transports, transport)
			continue
		}
		if _, err := transport.client.DaemonStatus(ctx); !errors.Is(err, client.ErrNoDaemon) {
			t.Errorf("DaemonStatus over %s error = %v, want client.ErrNoDaemon", transport.name, err)
		}
		if _, err := transport.client.DaemonEvents(ctx); !errors.Is(err, client.ErrNoDaemon) {
			t.Errorf("DaemonEvents over %s error = %v, want client.ErrNoDaemon", transport.name, err)
		}
	}

	status := daemons.same(t, "DaemonStatus", func(c client.Client) outcome { return result(c.DaemonStatus(ctx)) })
	if got, ok := status.Value.(contract.DaemonStatus); !ok || !reflect.DeepEqual(got.Roots, []string{f.root}) {
		t.Errorf("DaemonStatus = %+v", status)
	}
	daemons.same(t, "DaemonRoots", func(c client.Client) outcome { return result(c.DaemonRoots(ctx)) })
	opened := daemons.same(t, "DaemonOpen within a root", func(c client.Client) outcome { return result(c.DaemonOpen(ctx, filepath.Join(f.root, "notes"))) })
	if got, ok := opened.Value.(contract.DaemonOpenResult); !ok || got.Added || got.Root != f.root || got.Project != filepath.Join(f.root, "notes") {
		t.Errorf("DaemonOpen = %+v", opened)
	}
	relative := daemons.same(t, "DaemonOpen relative", func(c client.Client) outcome { return result(c.DaemonOpen(ctx, "notes")) })
	var invalidRoot *client.Error
	if !errors.As(relative.Err, &invalidRoot) || invalidRoot.Code != contract.CodeInvalidRoot {
		t.Errorf("DaemonOpen relative error = %v, want %s", relative.Err, contract.CodeInvalidRoot)
	}
	daemons.same(t, "DaemonEvents first", func(c client.Client) outcome {
		stream, err := c.DaemonEvents(ctx)
		if err != nil {
			return outcome{Err: err}
		}
		defer stream.Close()
		return result(stream.Next())
	})
}
