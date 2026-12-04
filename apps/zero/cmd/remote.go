package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/remote"
	"github.com/flexdinesh/zero/internal/version"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
	"github.com/spf13/cobra"
)

// remoteDeps are the effects `zero --remote` uses; tests replace them.
type remoteDeps struct {
	roots      daemonRootsDeps
	start      func(ctx context.Context, socket string, request contract.DaemonRemoteRequest) (contract.DaemonRemote, error)
	served     func(ctx context.Context, socket string) ([]string, error)
	candidates func() []string
	getenv     func(string) string
	terminal   func(io.Writer) bool
	// foreground runs the daemon in this process until ctx ends.
	foreground func(ctx context.Context, opts daemonOptions, stderr io.Writer) error
}

func defaultRemoteDeps() remoteDeps {
	return remoteDeps{
		roots:      daemonRootsDeps{ensure: ensureAppDaemon, openRoot: openDaemonRoot},
		start:      startDaemonRemote,
		served:     servedRoots,
		candidates: detectCandidates,
		getenv:     os.Getenv,
		terminal:   isTerminal,
		foreground: runForegroundDaemon,
	}
}

func runRemote(ctx context.Context, opts options, stdout, stderr io.Writer) error {
	return serveRemote(ctx, opts, stdout, stderr, defaultRemoteDeps())
}

// serveRemote opens the paths in the daemon, starts its TCP listener, and
// prints how to connect. The daemon outlives this command: it stops itself
// when no UI needs it (decision 0098). With --foreground the daemon runs in
// this process instead, never stops itself, and ends with it (decision 0125).
func serveRemote(ctx context.Context, opts options, stdout, stderr io.Writer, deps remoteDeps) error {
	roots, err := validateRoots(opts.paths, opts.scanDepth, opts.scanDepthSet)
	if err != nil {
		return err
	}
	socket, err := resolveSocket(deps.roots.socket)
	if err != nil {
		return err
	}
	deps.roots.socket = socket
	deps.roots.cliName = opts.cliName
	deps.roots.readOnly = opts.readOnly
	var foreground *foregroundDaemon
	if opts.foreground {
		runCtx, cancel := context.WithCancel(ctx)
		foreground = startForegroundDaemon(runCtx, deps.foreground, daemonOptions{socket: socket, depth: opts.depth, scanDepth: opts.scanDepth, scanDepthSet: opts.scanDepthSet}, stderr)
		defer func() {
			cancel()
			_ = foreground.wait()
		}()
		readyCtx, cancelReady := context.WithTimeout(ctx, daemonTimeout)
		status, err := foreground.ready(readyCtx, socket)
		cancelReady()
		if err != nil {
			return err
		}
		deps.roots.ensure = func(context.Context, daemonOptions) (daemon.Status, bool, error) { return status, true, nil }
	}
	project, err := openDaemonRoots(ctx, roots, opts.depth, opts.scanDepth, opts.scanDepthSet, deps.roots, stderr)
	if err != nil {
		return err
	}
	timeout := daemonTimeout
	if opts.tailscale {
		timeout = tailscaleStartTimeout
	}
	startCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	status, err := deps.start(startCtx, socket, remoteRequest(opts))
	if err != nil {
		return opts.cliName.explainError(remoteFailure(err))
	}
	served, err := deps.served(startCtx, socket)
	if err != nil {
		return err
	}
	if opts.tailscale {
		writeRemoteStartup(stdout, remoteStartup{
			CLIName:     opts.cliName,
			Version:     "zero " + version.Number(),
			Directories: served,
			Tailnet:     withRepo(tailnetURL(status, project), project),
			FirstWait:   opts.remoteFirstWait,
			Grace:       opts.remoteGrace,
			Foreground:  opts.foreground,
		})
		if foreground != nil {
			return foreground.wait()
		}
		return nil
	}
	hosts := connectHosts(opts, deps.candidates)
	if len(hosts) == 0 {
		hosts = []string{defaultHost}
		_, _ = fmt.Fprintln(stderr, "could not detect this machine's address; edit the host in the string below, or tunnel with ssh -L")
	}
	endpoint, err := endpointOf(status, hosts)
	if err != nil {
		return err
	}
	invite := connection.Invite{Endpoint: endpoint, Project: project}
	info := remoteStartup{
		CLIName:     opts.cliName,
		Version:     "zero " + version.Number(),
		Directories: served,
		Connect:     invite.Shell(),
		FirstWait:   opts.remoteFirstWait,
		Grace:       opts.remoteGrace,
		Foreground:  opts.foreground,
	}
	if opts.web {
		if info.Web, err = invite.WebURL(); err != nil {
			return err
		}
		info.Web = withRepo(info.Web, project)
		info.Links = deps.terminal(stdout) && deps.getenv("TERM") != "dumb"
	}
	if !opts.noCopy && deps.terminal(stdout) && deps.getenv("TERM") != "dumb" {
		_, _ = io.WriteString(stdout, osc52(connectCommand(info.Connect), deps.getenv))
		info.Copied = true
	}
	writeRemoteStartup(stdout, info)
	if foreground != nil {
		return foreground.wait()
	}
	return nil
}

// remoteRequest asks for the listener. A foreground daemon's own lifetime,
// which never closes it, applies instead of the waits.
func remoteRequest(opts options) contract.DaemonRemoteRequest {
	request := contract.DaemonRemoteRequest{FirstWait: opts.remoteFirstWait.String(), Grace: opts.remoteGrace.String()}
	if opts.foreground {
		request.FirstWait, request.Grace = "", ""
	}
	if opts.tailscale {
		request.Exposure = contract.RemoteExposureTailscale
	}
	if opts.hostSet {
		request.Host = opts.host
	}
	if opts.portSet {
		port := opts.port
		request.Port = &port
	}
	return request
}

// connectHosts is what the string offers: the one address asked for, or what
// this machine can be reached by when bound to every interface.
func connectHosts(opts options, candidates func() []string) []string {
	if ip := net.ParseIP(opts.host); opts.hostSet && (ip == nil || !ip.IsUnspecified()) {
		return []string{opts.host}
	}
	return candidates()
}

// foregroundDaemon is the daemon `--remote --foreground` runs in this
// process.
type foregroundDaemon struct {
	done chan struct{}
	err  error
}

// startForegroundDaemon runs the daemon until ctx ends.
func startForegroundDaemon(ctx context.Context, run func(context.Context, daemonOptions, io.Writer) error, opts daemonOptions, stderr io.Writer) *foregroundDaemon {
	d := &foregroundDaemon{done: make(chan struct{})}
	go func() {
		d.err = run(ctx, opts, stderr)
		close(d.done)
	}()
	return d
}

// wait returns the daemon's result once it has stopped.
func (d *foregroundDaemon) wait() error {
	<-d.done
	return d.err
}

// ready waits until this process's daemon answers on socket. Another
// process's daemon there is an error: the foreground one cannot take the
// socket.
func (d *foregroundDaemon) ready(ctx context.Context, socket string) (daemon.Status, error) {
	client := daemon.NewClient(socket)
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for {
		status, err := client.Status(ctx)
		if err == nil && status.PID == os.Getpid() {
			return status, nil
		}
		if err == nil {
			return daemon.Status{}, fmt.Errorf("%w at %s (pid %d); stop it with `%s daemon stop` to run in the foreground", daemon.ErrRunning, socket, status.PID, buildidentity.Name())
		}
		if !errors.Is(err, daemon.ErrNotRunning) {
			return daemon.Status{}, err
		}
		select {
		case <-d.done:
			if d.err == nil {
				return daemon.Status{}, errors.New("zero daemon stopped before it answered")
			}
			return daemon.Status{}, d.err
		case <-ctx.Done():
			return daemon.Status{}, fmt.Errorf("zero daemon did not answer at %s: %w", socket, ctx.Err())
		case <-ticker.C:
		}
	}
}

// runForegroundDaemon serves the daemon in this process with a lifetime that
// never stops it, so the container or service manager decides (decision
// 0125).
func runForegroundDaemon(ctx context.Context, opts daemonOptions, stderr io.Writer) error {
	if err := daemonSupported(); err != nil {
		return err
	}
	if _, err := remote.DefaultIdentityFile(); err != nil {
		return fmt.Errorf("cannot serve over TCP: %w", err)
	}
	return serveDaemon(ctx, opts, daemon.Lifetime{}, stderr)
}

func detectCandidates() []string {
	return remote.Candidates(os.Getenv("SSH_CONNECTION"), remote.RouteAddress(), remote.Interfaces())
}

func endpointOf(status contract.DaemonRemote, hosts []string) (connection.TLS, error) {
	credential, err := connection.ParseCredential(status.Credential)
	if err != nil {
		return connection.TLS{}, fmt.Errorf("zero daemon sent an unreadable credential: %w", err)
	}
	return connection.TLS{Hosts: hosts, Port: status.Port, Credential: credential}, nil
}

func startDaemonRemote(ctx context.Context, socket string, request contract.DaemonRemoteRequest) (contract.DaemonRemote, error) {
	return daemon.NewClient(socket).RemoteStart(ctx, request)
}

func servedRoots(ctx context.Context, socket string) ([]string, error) {
	return daemon.NewClient(socket).Roots(ctx)
}

func resolveSocket(socket string) (string, error) {
	if socket != "" {
		return socket, nil
	}
	socket, err := daemon.DefaultSocket()
	if err != nil {
		return "", fmt.Errorf("zero daemon is unavailable (%w)", err)
	}
	return socket, nil
}

var errRemoteUnavailable = errors.New("the running zero daemon cannot serve remotely; stop it with `" + buildidentity.Name() + " daemon stop` and run this again")

// tailscaleStartTimeout covers asking Tailscale for this machine's name and
// waiting for `tailscale serve` to report serving.
const tailscaleStartTimeout = 50 * time.Second

// remoteFailure explains an answer from a daemon older than --remote, or
// than --tailscale, which refuses the exposure field as an unknown body.
func remoteFailure(err error) error {
	var failure *daemon.ControlError
	if errors.As(err, &failure) && (failure.Status == http.StatusNotFound || failure.Code == contract.CodeRemoteUnavailable) {
		return errRemoteUnavailable
	}
	if errors.As(err, &failure) && failure.Status == http.StatusBadRequest && failure.Code == contract.CodeInvalidRequest && strings.HasPrefix(failure.Message, "Send ") {
		return errRemoteUnavailable
	}
	if errors.As(err, &failure) && failure.Code == contract.CodeTailscaleUnavailable {
		return errors.New(failure.Message)
	}
	return err
}

// tailnetURL is where the tailnet reaches a Tailscale exposure, opening
// project when there is one (decision 0153).
func tailnetURL(status contract.DaemonRemote, project string) string {
	host := status.Host
	if status.Port != 443 {
		host = net.JoinHostPort(host, strconv.Itoa(status.Port))
	}
	target := url.URL{Scheme: "https", Host: host, Path: "/"}
	if project != "" {
		target.RawQuery = url.Values{"project": {project}}.Encode()
	}
	return target.String()
}

// newRemoteCommand manages the daemon's TCP listener.
func newRemoteCommand(name cliName) *cobra.Command {
	var socket string
	command := &cobra.Command{
		Use:           "remote",
		Short:         fmt.Sprintf("Manage serving to other machines, started by %s --remote or --tailscale", name),
		Args:          cobra.NoArgs,
		SilenceUsage:  true,
		SilenceErrors: true,
		// Runnable so NoArgs rejects unknown subcommands; bare, it prints help.
		RunE: func(command *cobra.Command, _ []string) error { return command.Help() },
	}
	command.PersistentFlags().StringVar(&socket, "socket", "", "daemon socket path (default: a private per-user directory)")
	subcommand := func(use, short string, action func(context.Context, *daemon.Client, io.Writer) error) *cobra.Command {
		return &cobra.Command{
			Use:           use,
			Short:         short,
			Args:          cobra.NoArgs,
			SilenceUsage:  true,
			SilenceErrors: true,
			RunE: func(command *cobra.Command, _ []string) error {
				resolved, err := resolveSocket(socket)
				if err != nil {
					return err
				}
				ctx, cancel := context.WithTimeout(command.Context(), daemonTimeout)
				defer cancel()
				return name.explainError(action(ctx, daemon.NewClient(resolved), command.OutOrStdout()))
			},
		}
	}
	var asJSON bool
	status := subcommand("status", "Print whether this machine serves to other machines, and how to reach it", func(ctx context.Context, client *daemon.Client, stdout io.Writer) error {
		return remoteStatus(ctx, client, asJSON, detectCandidates, stdout)
	})
	status.Flags().BoolVar(&asJSON, "json", false, "print status as JSON")
	command.AddCommand(
		status,
		subcommand("stop", "Stop serving to other machines now", remoteStop),
		subcommand("rotate", "Replace the identity; existing connect strings stop working", func(ctx context.Context, client *daemon.Client, stdout io.Writer) error {
			return remoteRotate(ctx, client, remote.DefaultIdentityFile, detectCandidates, stdout)
		}),
	)
	return command
}

func remoteStatus(ctx context.Context, client *daemon.Client, asJSON bool, candidates func() []string, stdout io.Writer) error {
	status, err := client.RemoteStatus(ctx)
	if errors.Is(err, daemon.ErrNotRunning) {
		status, err = contract.DaemonRemote{}, nil
	}
	if err != nil {
		return remoteFailure(err)
	}
	if asJSON {
		return writeDaemonJSON(stdout, status)
	}
	if !status.Listening {
		_, _ = fmt.Fprintln(stdout, "not serving over TCP")
		return nil
	}
	if status.Exposure == contract.RemoteExposureTailscale {
		_, _ = fmt.Fprintf(stdout, "serving over Tailscale, %d connected\nopen: %s\n", status.Clients, tailnetURL(status, ""))
		return nil
	}
	_, _ = fmt.Fprintf(stdout, "serving on port %d, %d connected\n", status.Port, status.Clients)
	return writeConnect(status, candidates, stdout)
}

func writeConnect(status contract.DaemonRemote, candidates func() []string, stdout io.Writer) error {
	hosts := candidates()
	if status.Host != "" && !unspecifiedHost(status.Host) {
		hosts = []string{status.Host}
	}
	if len(hosts) == 0 {
		hosts = []string{defaultHost}
	}
	endpoint, err := endpointOf(status, hosts)
	if err != nil {
		return err
	}
	_, _ = fmt.Fprintf(stdout, "connect: %s\n", connectCommand(endpoint.Shell()))
	writeConnectNameHint(stdout)
	return nil
}

var connectNameHint = "if " + buildidentity.DisplayName() + " is installed under another command name on your computer, substitute that name for " + buildidentity.Name() + "."

func writeConnectNameHint(stdout io.Writer) {
	_, _ = fmt.Fprintln(stdout, connectNameHint)
}

func unspecifiedHost(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsUnspecified()
}

func remoteStop(ctx context.Context, client *daemon.Client, stdout io.Writer) error {
	status, err := client.RemoteStatus(ctx)
	if errors.Is(err, daemon.ErrNotRunning) || (err == nil && !status.Listening) {
		_, _ = fmt.Fprintln(stdout, "not serving over TCP")
		return nil
	}
	if err != nil {
		return remoteFailure(err)
	}
	if err := client.RemoteStop(ctx); err != nil {
		return remoteFailure(err)
	}
	if status.Exposure == contract.RemoteExposureTailscale {
		_, _ = fmt.Fprintln(stdout, "stopped serving over Tailscale")
		return nil
	}
	_, _ = fmt.Fprintln(stdout, "stopped serving over TCP")
	return nil
}

// remoteRotate replaces the identity through the daemon, which must drop the
// old one, or directly when none runs.
func remoteRotate(ctx context.Context, client *daemon.Client, identityFile func() (string, error), candidates func() []string, stdout io.Writer) error {
	status, err := client.RemoteRotate(ctx)
	if errors.Is(err, daemon.ErrNotRunning) {
		path, pathErr := identityFile()
		if pathErr != nil {
			return pathErr
		}
		_, err = remote.RotateIdentity(path)
		status = contract.DaemonRemote{}
	}
	if err != nil {
		return remoteFailure(err)
	}
	_, _ = fmt.Fprintln(stdout, "rotated: existing connect strings no longer work")
	if !status.Listening {
		return nil
	}
	return writeConnect(status, candidates, stdout)
}

// minutesText writes a wait as people say it; other durations stay exact.
func minutesText(d time.Duration) string {
	if d >= time.Minute && d%time.Minute == 0 {
		return fmt.Sprintf("%d min", int(d.Minutes()))
	}
	return d.String()
}
