// Package cmd defines the zero command-line interface.
package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path/filepath"
	goruntime "runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/browser"
	"github.com/flexdinesh/zero/internal/control"
	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/runtime"
	"github.com/flexdinesh/zero/internal/sandbox"
	"github.com/flexdinesh/zero/internal/version"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/contract"
	"github.com/spf13/cobra"
)

const defaultHost = "localhost"

// Default scan limits; `zero serve-stdio` uses them as is. A project's scan
// has no depth limit: it stops at its entry budget and lists the folders
// left unread (decision 0206).
const (
	defaultDepth     = -1
	defaultScanDepth = 10
)

type options struct {
	cliName   cliName
	paths     []string
	depth     int
	scanDepth int
	// treeBudget overrides app.DefaultTreeBudget (hidden; tests and dev).
	treeBudget int
	// scanDepthSet reports --scan-depth given, which then bounds discovery
	// in broad roots too (decision 0194).
	scanDepthSet bool
	host         string
	hostSet      bool
	port         int
	portSet      bool
	noOpen       bool
	// readOnly serves the roots read-only (decision 0196).
	readOnly   bool
	controlDir string
	// repo finds the project by its repository's identity instead of a path
	// (decision 0188); normalized.
	repo string
	// Root command only (decision 0098).
	remote          bool
	tailscale       bool
	web             bool
	noCopy          bool
	foreground      bool
	remoteFirstWait time.Duration
	remoteGrace     time.Duration
}

type runner func(context.Context, options, io.Reader, io.Writer, io.Writer) error

// Execute runs the root command until the server exits or receives a signal.
func Execute() error {
	// A CLI installed by attach shares the stdio server's HOME, even when
	// invoked directly by an agent or by docker exec for MCP.
	if self, err := os.Executable(); err == nil && self == sandbox.BinaryPath() {
		if err := os.Setenv("HOME", sandbox.InstallDir); err != nil {
			return err
		}
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return newNamedRootCommand(cliName(filepath.Base(os.Args[0])), runApp, run).ExecuteContext(ctx)
}

// newRootCommandWith builds zero: bare, it opens the desktop app with
// runApp; `zero browser` serves in a web browser with runBrowser.
func newRootCommandWith(runApp, runBrowser runner) *cobra.Command {
	return newNamedRootCommand(cliName(buildidentity.Name()), runApp, runBrowser)
}

func newNamedRootCommand(name cliName, runApp, runBrowser runner) *cobra.Command {
	command := newServeCommand(name.String()+" [path]", runApp, addRemoteFlags)
	command.Short = "Open local files in the " + buildidentity.DisplayName() + " app, falling back to a web browser"
	command.Flags().Lookup("no-open").Usage = "print the desktop app URL instead of opening it (in browser mode, do not open the browser)"
	command.Version = version.String()
	command.SetVersionTemplate("{{.Version}}\n")
	command.CompletionOptions.DisableDefaultCmd = true
	// The update notice (decision 0147) shows on interactive commands only.
	command.PersistentPreRun = func(command *cobra.Command, _ []string) { updateNotice(command, defaultUpdateDeps()) }
	withUpdateNotice(command)
	command.AddCommand(withUpdateNotice(newServeCommand("browser [path]", runBrowser, nil)))
	command.AddCommand(withUpdateNotice(newBenchCommand()))
	command.AddCommand(withUpdateNotice(newConnectCommand()))
	command.AddCommand(withUpdateNotice(newAttachCommand(runAttach)))
	command.AddCommand(newServeStdioCommand())
	command.AddCommand(newConnectionCommand())
	command.AddCommand(withUpdateNotice(newRemoteCommand(name)))
	command.AddCommand(withUpdateNotice(newWalkthroughCommand(publishWalkthrough)))
	command.AddCommand(withUpdateNotice(newFeedbackCommand()))
	command.AddCommand(newMCPCommand())
	command.AddCommand(newDaemonCommand())
	command.AddCommand(newUpdateCommand())
	command.AddCommand(newLicensesCommand())
	return command
}

// addRemoteFlags adds what only the root command accepts.
func addRemoteFlags(command *cobra.Command, opts *options) {
	flags := command.Flags()
	flags.BoolVar(&opts.remote, "remote", false, "serve to other machines over TLS and print a "+buildidentity.Name()+" connect string")
	flags.BoolVar(&opts.tailscale, "tailscale", false, "serve to your tailnet over HTTPS with tailscale serve (--port sets the HTTPS port, default 7971)")
	flags.BoolVar(&opts.web, "web", false, "with --remote, also print a browser link")
	flags.BoolVar(&opts.noCopy, "no-copy", false, "with --remote, do not copy the connect command to the clipboard")
	flags.BoolVar(&opts.foreground, "foreground", false, "with --remote or --tailscale, run the daemon in this process until it is stopped, as in a container")
	flags.DurationVar(&opts.remoteFirstWait, "remote-first-wait", daemon.DefaultRemoteFirstWait, "how long --remote or --tailscale waits for a first UI")
	flags.DurationVar(&opts.remoteGrace, "remote-grace", daemon.DefaultRemoteGrace, "how long --remote or --tailscale outlives its last UI")
	_ = flags.MarkHidden("remote-first-wait")
	_ = flags.MarkHidden("remote-grace")
}

// newServeCommand builds a command that serves directories. The root command
// and the browser subcommand share it so both accept the same flags and run
// the same validation; addFlags adds a command's own.
func newServeCommand(use string, runCommand runner, addFlags func(*cobra.Command, *options)) *cobra.Command {
	var opts options
	command := &cobra.Command{
		Use:           use,
		Short:         "Browse local files in a web browser",
		Args:          cobra.MaximumNArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(command *cobra.Command, args []string) error {
			// A positional path is shorthand for one --path.
			opts.paths = append(args, opts.paths...)
			if command.Flags().Changed("repo") {
				repo, err := normalizeRepo(opts.repo, opts.paths)
				if err != nil {
					return err
				}
				opts.repo = repo
			}
			// Without a path nothing is added: bare zero opens the app on the
			// daemon's folders, and browser mode asks for one (decision 0191).
			if opts.depth < -1 {
				return errors.New(depthRange)
			}
			if opts.scanDepth < 0 {
				return errors.New("--scan-depth must be zero or greater")
			}
			if opts.treeBudget < 0 {
				return errors.New("--tree-budget must be zero or greater")
			}
			if opts.port < 0 || opts.port > 65535 {
				return errors.New("--port must be between 0 and 65535")
			}
			if opts.host != defaultHost && net.ParseIP(opts.host) == nil {
				return errors.New("--host must be a valid IP address")
			}
			if opts.web && !opts.remote {
				return errors.New("--web needs --remote")
			}
			if opts.noCopy && !opts.remote {
				return errors.New("--no-copy needs --remote")
			}
			if opts.tailscale && opts.remote {
				return errors.New("--tailscale and --remote cannot be combined")
			}
			if opts.tailscale && command.Flags().Changed("host") {
				return errors.New("--host does not apply to --tailscale: the tailnet reaches this machine by its MagicDNS name")
			}
			if opts.tailscale && command.Flags().Changed("port") && opts.port == 0 {
				return errors.New("--port must be between 1 and 65535 with --tailscale")
			}
			if opts.foreground && !opts.remote && !opts.tailscale {
				return errors.New("--foreground needs --remote or --tailscale")
			}
			opts.scanDepthSet = command.Flags().Changed("scan-depth")
			opts.hostSet = command.Flags().Changed("host")
			opts.portSet = command.Flags().Changed("port")
			opts.cliName = cliName(command.Root().Name())
			return opts.cliName.explainError(runCommand(command.Context(), opts, command.InOrStdin(), command.OutOrStdout(), command.ErrOrStderr()))
		},
	}
	addBrowserFlags(command, &opts)
	if addFlags != nil {
		addFlags(command, &opts)
	}
	return command
}

// Usage and range of --depth and the hidden --tree-budget (decision 0206).
const (
	depthUsage      = "deepest folder level a project's scan reads; deeper folders load when opened (-1: no limit)"
	depthRange      = "--depth must be zero or greater, or -1 for no limit"
	treeBudgetUsage = "entries a project's scan reads before the rest wait to be opened (0: the default)"
)

func addBrowserFlags(command *cobra.Command, opts *options) {
	flags := command.Flags()
	flags.StringArrayVar(&opts.paths, "path", nil, "add a directory to serve (repeatable); a positional path is shorthand for one")
	flags.IntVar(&opts.depth, "depth", defaultDepth, depthUsage)
	flags.IntVar(&opts.treeBudget, "tree-budget", 0, treeBudgetUsage)
	_ = flags.MarkHidden("tree-budget")
	flags.IntVar(&opts.scanDepth, "scan-depth", defaultScanDepth, "maximum directory depth to search for git repositories")
	flags.StringVar(&opts.host, "host", defaultHost, "IP address to bind")
	flags.IntVar(&opts.port, "port", 0, "port (0 asks the OS); defaults to the first free port from 7971 to 7980")
	flags.BoolVar(&opts.noOpen, "no-open", false, "do not open the browser automatically")
	flags.BoolVar(&opts.readOnly, "read-only", false, "serve the folder read-only: nothing can be edited, staged, or committed")
	flags.StringVar(&opts.repo, "repo", "", "open the checkout of a repository identity or remote URL (github.com/owner/repo) that the zero daemon serves, instead of a path")
}

func run(ctx context.Context, opts options, stdin io.Reader, stdout, stderr io.Writer) error {
	opts, err := withRepoPath(ctx, opts, daemonCheckouts)
	if err != nil {
		return err
	}
	if len(opts.paths) == 0 {
		return opts.cliName.explainError(errNoPath)
	}
	rootSet, err := projects.NewRootSet(opts.paths)
	if err != nil {
		return err
	}
	roots := rootSet.List()
	for _, root := range roots {
		rootSet.SetReadOnly(root, opts.readOnly)
	}

	// Validate the root before binding a port or opening a browser.
	discoveryStarted := time.Now()
	discovery := projects.Discover(roots, opts.scanDepth, projects.BroadDepth(opts.scanDepth, opts.scanDepthSet))
	discoveryDuration := time.Since(discoveryStarted)
	// NewRootSet rejected missing roots; an unreadable root still fails startup.
	if len(discovery.Skipped) > 0 {
		return discovery.Skipped[0].Err
	}

	// Published walkthroughs open the browser only when startup may (decision
	// 0047), at this server's own address, known before it serves.
	var address string
	var openBrowser func(string) error
	if shouldOpenBrowser(opts.noOpen, goruntime.GOOS, os.Getenv) {
		openBrowser = func(view string) error {
			err := browser.Open(address + view)
			if err != nil {
				_, _ = fmt.Fprintf(stderr, "  could not open browser: %v\n", err)
			}
			return err
		}
	}
	host := opts.host
	if host == "" {
		host = defaultHost
	}
	// Plain HTTP beyond loopback has no authentication: it is view only
	// (decisions 0196, 0218).
	rt, err := runtime.New(runtime.Config{Roots: rootSet, ScanDepth: opts.scanDepth, ScanDepthExplicit: opts.scanDepthSet, Depth: opts.depth, TreeBudget: opts.treeBudget, OpenBrowser: openBrowser,
		Server: app.ServerInfo{Mode: contract.DiagnosticsBrowser, InstallMethod: installMethodName}, Unauthenticated: !loopbackHost(host)})
	if err != nil {
		return err
	}
	// Stops language servers after the HTTP server shuts down.
	defer rt.Close()
	controlDir := opts.controlDir
	if controlDir == "" {
		controlDir, err = control.DefaultDirectory()
		if err != nil {
			return err
		}
	}
	registry := control.NewRegistry(controlDir)
	listener, err := openListener(host, opts, stdout, listen)
	if errors.Is(err, errDefaultPortsBusy) {
		servers, lookupErr := runningDefaultServers(ctx, registry, host)
		if lookupErr != nil {
			return lookupErr
		}
		if !confirmStopServers(stdin, stdout, len(servers)) {
			return nil
		}
		stopCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if err := stopServers(stopCtx, servers); err != nil {
			return err
		}
		listener, err = waitForListener(stopCtx, host, defaultPortStart, listen)
	}
	if err != nil {
		if opts.portSet {
			return fmt.Errorf("listen on %s port %d: %w", host, opts.port, err)
		}
		return fmt.Errorf("listen on %s: %w", host, err)
	}

	port, err := listenerPort(listener.Addr())
	if err != nil {
		_ = listener.Close()
		return err
	}
	instance, err := registry.Register(host, port)
	if err != nil {
		_ = listener.Close()
		return err
	}
	defer func() { _ = instance.Close() }()
	base := serverURL(host, port)
	address = strings.TrimSuffix(base, "/")
	// The page opens the first root rather than asking (decision 0153).
	url := withRepo(projectURL(base, roots[0]), roots[0])
	writeStartup(stdout, startupInfo{
		Version:      version.Short(),
		Directories:  roots,
		URL:          url,
		Exposed:      !loopbackHost(host),
		Links:        linkTerminal(stdout, os.Getenv),
		ProjectCount: len(discovery.Projects),
		Discovery:    discoveryDuration,
	})
	if shouldOpenBrowser(opts.noOpen, goruntime.GOOS, os.Getenv) {
		go func() {
			if err := browser.Open(url); err != nil {
				_, _ = fmt.Fprintf(stderr, "  could not open browser: %v\n", err)
			}
		}()
	}

	serveCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	go func() {
		select {
		case <-instance.StopRequested():
			cancel()
		case <-serveCtx.Done():
		}
	}()
	// A loopback listener's clients share this host; any other may not.
	handler := rt.Handler()
	if loopbackHost(host) {
		handler = rt.LocalHandler()
	}
	return rt.Serve(serveCtx, listener, instance.Handler(handler))
}

func listen(host string, port int) (net.Listener, error) {
	return net.Listen("tcp", net.JoinHostPort(host, strconv.Itoa(port)))
}

func listenerPort(address net.Addr) (int, error) {
	_, rawPort, err := net.SplitHostPort(address.String())
	if err != nil {
		return 0, fmt.Errorf("read local server address %q: %w", address.String(), err)
	}
	port, err := strconv.Atoi(rawPort)
	if err != nil {
		return 0, fmt.Errorf("read local server port %q: %w", rawPort, err)
	}
	return port, nil
}

// shouldOpenBrowser reports whether zero may open a browser: never with
// --no-open or on a machine without a UI (decision 0076).
func shouldOpenBrowser(noOpen bool, goos string, getenv func(string) string) bool {
	return !noOpen && !noUI(goos, getenv)
}
