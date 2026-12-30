package cmd

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/fatih/color"
	"github.com/flexdinesh/zero/internal/control"
	"github.com/spf13/cobra"
)

// newRootCommand runs runCommand for both bare zero and zero browser, so
// flag parsing and validation tests cover both commands alike.
func newRootCommand(runCommand runner) *cobra.Command {
	return newRootCommandWith(runCommand, runCommand)
}

func TestRootCommandOpensAppAndBrowserServes(t *testing.T) {
	for _, test := range []struct {
		args []string
		want string
	}{
		{nil, "app"},
		{[]string{"docs", "--depth", "3"}, "app"},
		{[]string{"browser"}, "browser"},
		{[]string{"browser", "docs", "--depth", "3"}, "browser"},
	} {
		var called []string
		record := func(name string) runner {
			return func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
				called = append(called, name)
				return nil
			}
		}
		command := newRootCommandWith(record("app"), record("browser"))
		command.SetArgs(test.args)
		if err := command.Execute(); err != nil {
			t.Fatal(err)
		}
		if strings.Join(called, ",") != test.want {
			t.Errorf("Execute(%v) ran %v, want %s", test.args, called, test.want)
		}
	}
}

func TestRootCommandDefaults(t *testing.T) {
	var got options
	command := newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
		got = opts
		return nil
	})
	command.SetArgs(nil)
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	// No path adds no folder, not even "." (decision 0191).
	if len(got.paths) != 0 || got.depth != -1 || got.scanDepth != 10 || got.scanDepthSet || got.host != defaultHost || got.hostSet || got.port != 0 || got.portSet || got.noOpen {
		t.Fatalf("default options = %+v", got)
	}
}

func TestRootCommandHelpUsesZero(t *testing.T) {
	var output bytes.Buffer
	command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
		t.Fatal("runner called for help")
		return nil
	})
	command.SetOut(&output)
	command.SetArgs([]string{"--help"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if got := output.String(); !strings.Contains(got, "Usage:\n  zero [path] [flags]") {
		t.Fatalf("help output = %q", got)
	}
}

func TestRootCommandPrintsVersionWithoutRunning(t *testing.T) {
	var output bytes.Buffer
	command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
		t.Fatal("runner called for version")
		return nil
	})
	command.SetOut(&output)
	command.SetArgs([]string{"--version"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if got, want := output.String(), "zero dev\n"; got != want {
		t.Fatalf("version output = %q, want %q", got, want)
	}
}

func TestRootCommandParsesAdditiveFlags(t *testing.T) {
	var got options
	command := newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
		got = opts
		return nil
	})
	command.SetArgs([]string{"docs", "--depth", "3", "--host", "192.0.2.10", "--port", "8080", "--no-open"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if strings.Join(got.paths, ",") != "docs" || got.depth != 3 || got.host != "192.0.2.10" || !got.hostSet || got.port != 8080 || !got.portSet || !got.noOpen {
		t.Fatalf("parsed options = %+v", got)
	}
}

// A given --scan-depth, even at its default, bounds broad roots too
// (decision 0194).
func TestRootCommandReportsAGivenScanDepth(t *testing.T) {
	got, err := executeCommand(t, []string{"docs", "--scan-depth", "10"})
	if err != nil {
		t.Fatal(err)
	}
	if got.scanDepth != 10 || !got.scanDepthSet {
		t.Fatalf("parsed options = %+v, want scan depth 10 given", got)
	}
}

func TestRootCommandForegroundNeedsRemote(t *testing.T) {
	var got options
	command := newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
		got = opts
		return nil
	})
	command.SetArgs([]string{"docs", "--foreground"})
	if err := command.Execute(); err == nil || err.Error() != "--foreground needs --remote or --tailscale" {
		t.Errorf("--foreground alone = %v", err)
	}
	command.SetArgs([]string{"docs", "--remote", "--foreground"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if !got.remote || !got.foreground {
		t.Errorf("parsed options = %+v", got)
	}
	command.SetArgs([]string{"browser", "--foreground"})
	if err := command.Execute(); err == nil {
		t.Error("zero browser accepted --foreground")
	}
}

func TestRootCommandTailscaleFlags(t *testing.T) {
	var got options
	// Flags persist across runs of one command.
	fresh := func() *cobra.Command {
		return newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
			got = opts
			return nil
		})
	}
	for _, test := range []struct {
		args []string
		err  string
	}{
		{[]string{"docs", "--tailscale", "--remote"}, "--tailscale and --remote cannot be combined"},
		{[]string{"docs", "--tailscale", "--host", "127.0.0.1"}, "--host does not apply to --tailscale"},
		{[]string{"docs", "--tailscale", "--port", "0"}, "--port must be between 1 and 65535 with --tailscale"},
		{[]string{"docs", "--tailscale", "--web"}, "--web needs --remote"},
		{[]string{"docs", "--no-copy"}, "--no-copy needs --remote"},
		{[]string{"docs", "--tailscale", "--no-copy"}, "--no-copy needs --remote"},
	} {
		command := fresh()
		command.SetArgs(test.args)
		if err := command.Execute(); err == nil || !strings.HasPrefix(err.Error(), test.err) {
			t.Errorf("%v = %v, want %s", test.args, err, test.err)
		}
	}
	command := fresh()
	command.SetArgs([]string{"docs", "--tailscale", "--foreground", "--port", "443"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if !got.tailscale || !got.foreground || got.port != 443 || !got.portSet || got.remote {
		t.Errorf("parsed options = %+v", got)
	}
	if chooseLaunch(got, "linux", func(string) string { return "" }) != launchRemote {
		t.Error("--tailscale does not serve")
	}
}

func TestRootCommandMergesPaths(t *testing.T) {
	for _, test := range []struct {
		args []string
		want string
	}{
		{[]string{"--path", "work", "--path", "personal"}, "work,personal"},
		{[]string{"docs", "--path", "work"}, "docs,work"},
		{[]string{"--path", "work", "docs"}, "docs,work"},
	} {
		var got options
		command := newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
			got = opts
			return nil
		})
		command.SetArgs(test.args)
		if err := command.Execute(); err != nil {
			t.Fatal(err)
		}
		if paths := strings.Join(got.paths, ","); paths != test.want {
			t.Errorf("Execute(%v) paths = %s, want %s", test.args, paths, test.want)
		}
	}
}

func TestRootCommandValidatesArguments(t *testing.T) {
	tests := [][]string{
		{"one", "two"},
		{"--depth", "-2"},
		{"--tree-budget", "-1"},
		{"--scan-depth", "-1"},
		{"--host", "example.com"},
		{"--port", "65536"},
	}
	for _, args := range tests {
		command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
			t.Fatal("runner called for invalid arguments")
			return nil
		})
		command.SetArgs(args)
		if err := command.Execute(); err == nil {
			t.Fatalf("Execute(%v) error = nil", args)
		}
	}
}

func TestRunSelectsFreePortAndStopsWithContext(t *testing.T) {
	disableColor(t)
	root := resolvedTempDir(t)
	if err := os.WriteFile(filepath.Join(root, "README.md"), []byte("# Test\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var stdout, stderr bytes.Buffer
	if err := run(ctx, options{paths: []string{root}, depth: 5, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &stderr); err != nil {
		t.Fatal(err)
	}
	localPort := ""
	for _, line := range strings.Split(stdout.String(), "\n") {
		// The URL opens the served root (decision 0153).
		if address, ok := strings.CutPrefix(line, "  web:      http://localhost:"); ok {
			if port, query, found := strings.Cut(address, "/?"); found && query == (url.Values{"project": {root}}).Encode() {
				localPort = port
			}
		}
	}
	port, err := strconv.Atoi(localPort)
	if err != nil || port < defaultPortStart || port > defaultPortEnd {
		t.Fatalf("stdout = %q", stdout.String())
	}
	if !strings.Contains(stdout.String(), "  zero dev\n") ||
		!strings.Contains(stdout.String(), "  serving directory:  "+root+"\n") ||
		!strings.Contains(stdout.String(), "  projects discovered: 1  (") ||
		!strings.Contains(stdout.String(), "ms)\n") ||
		!strings.HasSuffix(stdout.String(), "  ctrl-c to stop.\n") {
		t.Fatalf("stdout = %q", stdout.String())
	}
	if stderr.Len() != 0 {
		t.Fatalf("stderr = %q", stderr.String())
	}
}

func TestListenDefaultsToLoopback(t *testing.T) {
	listener, err := listen(defaultHost, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatalf("listener address type = %T", listener.Addr())
	}
	if !address.IP.IsLoopback() {
		t.Fatalf("listener address = %s, want loopback", address)
	}
}

func TestListenBindsPassedIP(t *testing.T) {
	listener, err := listen("0.0.0.0", 0)
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()

	address, ok := listener.Addr().(*net.TCPAddr)
	if !ok {
		t.Fatalf("listener address type = %T", listener.Addr())
	}
	if !address.IP.IsUnspecified() {
		t.Fatalf("listener address = %s, want wildcard", address)
	}
}

func TestWriteStartup(t *testing.T) {
	disableColor(t)
	var output bytes.Buffer
	writeStartup(&output, startupInfo{
		Version:      "zero 1.2.3",
		Directories:  []string{"/tmp/notes"},
		URL:          "http://localhost:4173/",
		ProjectCount: 12,
		Discovery:    42 * time.Millisecond,
	})

	want := "  zero 1.2.3\n" +
		"  serving directory:  /tmp/notes\n" +
		"  web:      http://localhost:4173/\n" +
		"\n" +
		"  projects discovered: 12  (42ms)\n" +
		"  ctrl-c to stop.\n"
	if output.String() != want {
		t.Fatalf("output = %q, want %q", output.String(), want)
	}

	output.Reset()
	writeStartup(&output, startupInfo{Version: "zero 1.2.3", Directories: []string{"/tmp/a", "/tmp/b"}, URL: "http://localhost:4173/"})
	if got := output.String(); !strings.Contains(got, "  serving directories:  /tmp/a\n                        /tmp/b\n") {
		t.Fatalf("multi-root output = %q", got)
	}

	output.Reset()
	writeStartup(&output, startupInfo{Version: "zero 1.2.3", Directories: []string{"/tmp/a"}, URL: "http://10.0.0.5:7971/", Exposed: true, Links: true})
	want = "  web:      " + hyperlink("http://10.0.0.5:7971/", true) + "\n" +
		"  no authentication: anyone who can reach this address can read the served files.\n"
	if got := output.String(); !strings.Contains(got, want) {
		t.Fatalf("exposed output = %q, want it to contain %q", got, want)
	}
}

func TestShouldOpenBrowser(t *testing.T) {
	tests := []struct {
		name   string
		goos   string
		noOpen bool
		env    map[string]string
		want   bool
	}{
		{name: "macOS session", goos: "darwin", want: true},
		{name: "Linux X11 session", goos: "linux", env: map[string]string{"DISPLAY": ":0"}, want: true},
		{name: "Linux Wayland session", goos: "linux", env: map[string]string{"WAYLAND_DISPLAY": "wayland-0"}, want: true},
		{name: "Linux without a display", goos: "linux", want: false},
		{name: "no-open flag", goos: "darwin", noOpen: true, want: false},
		{name: "SSH connection", goos: "darwin", env: map[string]string{"SSH_CONNECTION": "client server"}, want: false},
		{name: "SSH client", goos: "linux", env: map[string]string{"SSH_CLIENT": "client", "DISPLAY": ":0"}, want: false},
		{name: "SSH TTY", goos: "darwin", env: map[string]string{"SSH_TTY": "/dev/pts/1"}, want: false},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			getenv := func(name string) string { return test.env[name] }
			if got := shouldOpenBrowser(test.noOpen, test.goos, getenv); got != test.want {
				t.Fatalf("shouldOpenBrowser() = %t, want %t", got, test.want)
			}
		})
	}
}

func TestRunReportsOccupiedExplicitPort(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	port := listener.Addr().(*net.TCPAddr).Port
	root := t.TempDir()
	err = run(context.Background(), options{paths: []string{root}, depth: 5, host: "127.0.0.1", port: port, portSet: true, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &bytes.Buffer{}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "listen on 127.0.0.1 port") {
		t.Fatalf("run() error = %v", err)
	}
}

func TestEphemeralServersStayIndependent(t *testing.T) {
	disableColor(t)
	controlDir := t.TempDir()
	start := func(content string) (string, string, func()) {
		t.Helper()
		root := t.TempDir()
		if err := os.WriteFile(filepath.Join(root, "README.md"), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithCancel(context.Background())
		reader, writer := io.Pipe()
		urls := make(chan string, 1)
		go func() {
			defer reader.Close()
			scanner := bufio.NewScanner(reader)
			for scanner.Scan() {
				if link, ok := strings.CutPrefix(scanner.Text(), "  web:      "); ok {
					base, _, _ := strings.Cut(link, "?")
					urls <- base
				}
			}
		}()
		done := make(chan error, 1)
		go func() {
			err := run(ctx, options{paths: []string{root}, depth: 5, host: "127.0.0.1", port: 0, portSet: true, noOpen: true, controlDir: controlDir}, strings.NewReader(""), writer, io.Discard)
			writer.Close()
			done <- err
		}()
		var once sync.Once
		stop := func() {
			once.Do(func() {
				cancel()
				select {
				case err := <-done:
					if err != nil {
						t.Error(err)
					}
				case <-time.After(10 * time.Second):
					t.Error("server did not stop")
				}
			})
		}
		t.Cleanup(stop)
		select {
		case address := <-urls:
			return address, root, stop
		case <-time.After(10 * time.Second):
			t.Fatal("server did not start")
			return "", root, stop
		}
	}
	read := func(address, root, want string) {
		t.Helper()
		client := http.Client{Timeout: 2 * time.Second}
		response, err := client.Get(address + "api/page?path=README.md&project=" + url.QueryEscape(root))
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, err := io.ReadAll(response.Body)
		if err != nil || response.StatusCode != http.StatusOK || !bytes.Contains(body, []byte(want)) {
			t.Fatalf("page = %s, status %d, error %v; want %q", body, response.StatusCode, err, want)
		}
	}
	first, firstRoot, stopFirst := start("first worktree")
	second, secondRoot, _ := start("second worktree")
	if first == second {
		t.Fatal("servers share a port")
	}
	read(first, firstRoot, "first worktree")
	read(second, secondRoot, "second worktree")
	stopFirst()
	read(second, secondRoot, "second worktree")
}

func disableColor(t *testing.T) {
	t.Helper()
	previous := color.NoColor
	color.NoColor = true
	t.Cleanup(func() { color.NoColor = previous })
}

func TestRootCommandRejectsRemovedFlags(t *testing.T) {
	for _, args := range [][]string{{"--file-type", "md"}, {"--filename", "*.md"}, {"--exclude", "drafts"}} {
		command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
			t.Fatal("runner called for removed flag")
			return nil
		})
		command.SetArgs(args)
		if err := command.Execute(); err == nil {
			t.Fatalf("%s accepted", args[0])
		}
	}
}

func TestRunDiscoversProjects(t *testing.T) {
	disableColor(t)
	root := t.TempDir()
	for _, repo := range []string{"api", "web", filepath.Join("deep", "a", "b", "c")} {
		if err := os.MkdirAll(filepath.Join(root, repo, ".git"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var stdout bytes.Buffer
	if err := run(ctx, options{paths: []string{root}, depth: 5, scanDepth: 3, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	// The root folder plus api and web; deep/a/b/c is beyond --scan-depth.
	if !strings.Contains(stdout.String(), "  projects discovered: 3  (") {
		t.Fatalf("stdout = %q", stdout.String())
	}
}

func TestRunWithoutAPathAsksForOne(t *testing.T) {
	var stdout bytes.Buffer
	err := run(context.Background(), options{depth: 5, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &bytes.Buffer{})
	// Browser mode cannot open a folder from the page: it serves none
	// implicitly (decision 0191).
	if !errors.Is(err, errNoPath) || !strings.Contains(err.Error(), "`zero browser .`") {
		t.Fatalf("err = %v, want errNoPath naming `zero browser .`", err)
	}
	if stdout.Len() != 0 {
		t.Errorf("stdout = %q, want nothing served", stdout.String())
	}
	named := run(context.Background(), options{depth: 5, noOpen: true, controlDir: t.TempDir(), cliName: "z"}, strings.NewReader(""), &stdout, &bytes.Buffer{})
	if !errors.Is(named, errNoPath) || !strings.Contains(named.Error(), "`z browser .`") {
		t.Errorf("err = %v, want the invoked name", named)
	}
}

func TestRunServesEveryPathAndRejectsOverlap(t *testing.T) {
	disableColor(t)
	parent := t.TempDir()
	work, personal := filepath.Join(parent, "work"), filepath.Join(parent, "personal")
	for _, repo := range []string{filepath.Join(work, "api"), filepath.Join(personal, "blog")} {
		if err := os.MkdirAll(filepath.Join(repo, ".git"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var stdout bytes.Buffer
	if err := run(ctx, options{paths: []string{work, personal, work}, depth: 5, scanDepth: 3, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &bytes.Buffer{}); err != nil {
		t.Fatal(err)
	}
	if got := stdout.String(); !strings.Contains(got, "serving directories:  ") || !strings.Contains(got, "  projects discovered: 4  (") {
		t.Fatalf("stdout = %q", got)
	}

	stdout.Reset()
	err := run(context.Background(), options{paths: []string{parent, work}, depth: 5, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "overlap") || stdout.Len() != 0 {
		t.Fatalf("run(nested roots) = %v, stdout %q; want overlap error before serving", err, stdout.String())
	}
}

func executeCommand(t *testing.T, args []string) (options, error) {
	t.Helper()
	var got options
	command := newRootCommand(func(_ context.Context, opts options, _ io.Reader, _, _ io.Writer) error {
		got = opts
		return nil
	})
	command.SetArgs(args)
	return got, command.Execute()
}

func TestBrowserCommandMatchesRoot(t *testing.T) {
	for _, args := range [][]string{
		nil,
		{"docs"},
		{"docs", "--path", "work", "--path", "personal", "--depth", "3", "--scan-depth", "2", "--host", "192.0.2.10", "--port", "8080", "--no-open"},
		{"--port", "0"},
	} {
		root, rootErr := executeCommand(t, args)
		browser, browserErr := executeCommand(t, append([]string{"browser"}, args...))
		if rootErr != nil || browserErr != nil {
			t.Fatalf("Execute(%v) errors = %v, %v", args, rootErr, browserErr)
		}
		// Only the root command has the remote flags.
		root.remoteFirstWait, root.remoteGrace = 0, 0
		if !reflect.DeepEqual(root, browser) {
			t.Errorf("Execute(%v) root = %+v, browser = %+v", args, root, browser)
		}
	}
}

func TestBrowserCommandAddsNoDefaultPath(t *testing.T) {
	got, err := executeCommand(t, []string{"browser"})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.paths) != 0 || got.depth != -1 || got.scanDepth != 10 || got.host != defaultHost || got.port != 0 || got.portSet || got.noOpen {
		t.Fatalf("browser options = %+v", got)
	}
}

func TestRootCommandServesPositionalDirectories(t *testing.T) {
	for _, test := range []struct {
		args []string
		want string
	}{
		{[]string{"somedir"}, "somedir"},
		{[]string{"./browser"}, "./browser"},
		{[]string{"./walkthrough"}, "./walkthrough"},
		{[]string{"browser", "browser"}, "browser"},
	} {
		got, err := executeCommand(t, test.args)
		if err != nil {
			t.Fatalf("Execute(%v) error = %v", test.args, err)
		}
		if paths := strings.Join(got.paths, ","); paths != test.want {
			t.Errorf("Execute(%v) paths = %s, want %s", test.args, paths, test.want)
		}
	}
}

func TestBrowserCommandValidatesArgumentsLikeRoot(t *testing.T) {
	for _, args := range [][]string{
		{"one", "two"},
		{"--depth", "-2"},
		{"--tree-budget", "-1"},
		{"--scan-depth", "-1"},
		{"--host", "example.com"},
		{"--port", "65536"},
		{"--filename", "*.md"},
	} {
		command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
			t.Fatal("runner called for invalid arguments")
			return nil
		})
		command.SetArgs(args)
		rootErr := command.Execute()
		command = newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
			t.Fatal("runner called for invalid arguments")
			return nil
		})
		command.SetArgs(append([]string{"browser"}, args...))
		browserErr := command.Execute()
		if rootErr == nil || browserErr == nil {
			t.Fatalf("Execute(%v) errors = %v, %v", args, rootErr, browserErr)
		}
		if rootErr.Error() != browserErr.Error() {
			t.Errorf("Execute(%v) root error = %q, browser error = %q", args, rootErr, browserErr)
		}
	}
}

func TestBrowserCommandHelp(t *testing.T) {
	var output bytes.Buffer
	command := newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
		t.Fatal("runner called for help")
		return nil
	})
	command.SetOut(&output)
	command.SetArgs([]string{"browser", "--help"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	if got := output.String(); !strings.Contains(got, "Usage:\n  zero browser [path] [flags]") {
		t.Fatalf("help output = %q", got)
	}
}

func TestWalkthroughSubcommandIsNotServed(t *testing.T) {
	newCommand := func() *cobra.Command {
		return newRootCommand(func(context.Context, options, io.Reader, io.Writer, io.Writer) error {
			t.Fatal("browser runner called for walkthrough")
			return nil
		})
	}
	command := newCommand()
	command.SetOut(io.Discard)
	command.SetErr(io.Discard)
	command.SetArgs([]string{"walkthrough", "publish", filepath.Join(t.TempDir(), "missing.json")})
	if err := command.Execute(); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("publish missing file error = %v", err)
	}

	var output bytes.Buffer
	command = newCommand()
	command.SetOut(&output)
	command.SetArgs([]string{"walkthrough", "--help"})
	if err := command.Execute(); err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"zero walkthrough [command]", "publish", "schema"} {
		if !strings.Contains(output.String(), want) {
			t.Errorf("help lacks %q:\n%s", want, output.String())
		}
	}

	command = newCommand()
	command.SetOut(io.Discard)
	command.SetArgs([]string{"walkthrough", "publsh"})
	if err := command.Execute(); err == nil || !strings.Contains(err.Error(), `unknown command "publsh"`) {
		t.Errorf("unknown walkthrough subcommand error = %v", err)
	}
}

func TestRunStopsOnControlRequest(t *testing.T) {
	disableColor(t)
	controlDir := t.TempDir()
	root := t.TempDir()
	reader, writer := io.Pipe()
	urls := make(chan string, 1)
	go func() {
		defer reader.Close()
		scanner := bufio.NewScanner(reader)
		for scanner.Scan() {
			if address, ok := strings.CutPrefix(scanner.Text(), "  web:      "); ok {
				urls <- address
			}
		}
	}()
	done := make(chan error, 1)
	go func() {
		err := run(context.Background(), options{paths: []string{root}, depth: 5, host: "127.0.0.1", port: 0, portSet: true, noOpen: true, controlDir: controlDir}, strings.NewReader(""), writer, io.Discard)
		writer.Close()
		done <- err
	}()
	var address string
	select {
	case address = <-urls:
	case <-time.After(10 * time.Second):
		t.Fatal("server did not start")
	}
	parsed, err := url.Parse(address)
	if err != nil {
		t.Fatal(err)
	}
	port, err := strconv.Atoi(parsed.Port())
	if err != nil {
		t.Fatal(err)
	}
	remote, err := control.NewRegistry(controlDir).Lookup("127.0.0.1", port)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := remote.Stop(ctx); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("run() = %v, want nil after control stop", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("server did not stop on control request")
	}
	if _, err := control.NewRegistry(controlDir).Lookup("127.0.0.1", port); err == nil {
		t.Fatal("control record remains after stop")
	}
}

func TestRunRejectsUnreadableRootBeforeServing(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads any directory")
	}
	root := t.TempDir()
	if err := os.Chmod(root, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(root, 0o700) })
	var stdout bytes.Buffer
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := run(ctx, options{paths: []string{root}, depth: 5, scanDepth: 3, noOpen: true, controlDir: t.TempDir()}, strings.NewReader(""), &stdout, &bytes.Buffer{})
	if err == nil || !strings.HasPrefix(err.Error(), "read discovery root: ") || stdout.Len() != 0 {
		t.Fatalf("run(unreadable root) = %v, stdout %q; want read discovery root error before serving", err, stdout.String())
	}
}

func TestRootCommandParsesReadOnly(t *testing.T) {
	for _, args := range [][]string{{"docs", "--read-only"}, {"browser", "docs", "--read-only"}} {
		got, err := executeCommand(t, args)
		if err != nil || !got.readOnly {
			t.Errorf("%v parsed readOnly %v, %v; want true", args, got.readOnly, err)
		}
	}
	if got, err := executeCommand(t, []string{"docs"}); err != nil || got.readOnly {
		t.Errorf("readOnly without the flag = %v, %v", got.readOnly, err)
	}
}

// Browser mode serves editable files, read-only with --read-only, and
// nothing editable beyond loopback, where plain HTTP has no authentication
// (decision 0196).
func TestRunDecidesWhatIsEditable(t *testing.T) {
	disableColor(t)
	for _, test := range []struct {
		name     string
		host     string
		readOnly bool
		want     string
	}{
		{"loopback", "127.0.0.1", false, ""},
		{"read-only", "127.0.0.1", true, "readOnlyRoot"},
		{"every interface", "0.0.0.0", false, "unauthenticated"},
	} {
		t.Run(test.name, func(t *testing.T) {
			root, err := filepath.EvalSymlinks(t.TempDir())
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(root, "README.md"), []byte("# Hi\n"), 0o644); err != nil {
				t.Fatal(err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			reader, writer := io.Pipe()
			ports := make(chan string, 1)
			go func() {
				defer reader.Close()
				scanner := bufio.NewScanner(reader)
				for scanner.Scan() {
					if link, ok := strings.CutPrefix(scanner.Text(), "  web:      http://"+test.host+":"); ok {
						port, _, _ := strings.Cut(link, "/")
						ports <- port
					}
				}
			}()
			done := make(chan error, 1)
			go func() {
				err := run(ctx, options{paths: []string{root}, depth: 5, host: test.host, port: 0, portSet: true, noOpen: true, readOnly: test.readOnly, controlDir: t.TempDir()}, strings.NewReader(""), writer, io.Discard)
				writer.Close()
				done <- err
			}()
			defer func() {
				cancel()
				if err := <-done; err != nil {
					t.Error(err)
				}
			}()
			var port string
			select {
			case port = <-ports:
			case <-time.After(10 * time.Second):
				t.Fatal("server did not start")
			}
			client := http.Client{Timeout: 2 * time.Second}
			response, err := client.Get("http://127.0.0.1:" + port + "/api/page?path=README.md&project=" + url.QueryEscape(root))
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			var page struct {
				Editable    bool   `json:"editable"`
				EditBlocked string `json:"editBlocked"`
			}
			if err := json.NewDecoder(response.Body).Decode(&page); err != nil {
				t.Fatal(err)
			}
			if page.EditBlocked != test.want || page.Editable != (test.want == "") {
				t.Errorf("page editable %v, blocked %q; want %q", page.Editable, page.EditBlocked, test.want)
			}
		})
	}
}
