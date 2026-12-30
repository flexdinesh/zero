package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"runtime"
	"strings"
	"time"

	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/internal/desktopapp"
	"github.com/flexdinesh/zero/internal/version"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
	"github.com/spf13/cobra"
)

var serverCLIHint = "If " + buildidentity.DisplayName() + " is installed under another command name on the server, substitute that name for " + buildidentity.Name() + " there."

// maxConnectText bounds a connection string read from standard input, well
// above eight hosts and the longest escaped path.
const maxConnectText = 64 << 10

type connectOptions struct {
	cliName cliName
	text    string
	host    string
	noOpen  bool
}

// connectDeps are the effects `zero connect` uses; tests replace them.
type connectDeps struct {
	goos      string
	getenv    func(string) string
	terminal  func(io.Writer) bool
	probe     func(context.Context, connection.TLS) (connection.TLS, contract.RemoteInfo, error)
	storePath func() (string, error)
	installed func(context.Context) (bool, error)
	openApp   func(context.Context, string) error
	now       func() time.Time
}

func defaultConnectDeps() connectDeps {
	return connectDeps{
		goos:      runtime.GOOS,
		getenv:    os.Getenv,
		terminal:  isTerminal,
		probe:     connection.Probe,
		storePath: connection.DefaultStorePath,
		installed: desktopapp.Installed,
		openApp:   desktopapp.Open,
		now:       time.Now,
	}
}

func newConnectCommand() *cobra.Command {
	var opts connectOptions
	command := &cobra.Command{
		Use:           "connect <string>",
		Short:         "Open a server started with " + buildidentity.Name() + " --remote in the desktop app",
		Long:          "Open a server started with " + buildidentity.Name() + " --remote in the desktop app.\nWith -, the string is read from standard input, which keeps it out of shell history and process lists.\n" + serverCLIHint,
		Args:          cobra.ExactArgs(1),
		SilenceUsage:  true,
		SilenceErrors: true,
		RunE: func(command *cobra.Command, args []string) error {
			opts.cliName = cliName(command.Root().Name())
			text, err := connectText(args[0], command.InOrStdin(), isTerminal)
			if err != nil {
				return err
			}
			opts.text = text
			return runConnect(command.Context(), opts, command.OutOrStdout(), command.ErrOrStderr(), defaultConnectDeps())
		},
	}
	command.Flags().StringVar(&opts.host, "host", "", "connect through this address instead, such as localhost for an ssh tunnel")
	command.Flags().BoolVar(&opts.noOpen, "no-open", false, "save the connection and print its link instead of opening it")
	return command
}

// connectText is the connection string: the argument, or standard input for -.
func connectText(argument string, stdin io.Reader, terminal func(io.Writer) bool) (string, error) {
	if argument != "-" {
		return argument, nil
	}
	if file, ok := stdin.(io.Writer); ok && terminal(file) {
		return "", errors.New("connect - reads the connection string from standard input; pipe it in, or give the string as the argument")
	}
	contents, err := io.ReadAll(io.LimitReader(stdin, maxConnectText+1))
	if err != nil {
		return "", fmt.Errorf("read connection string: %w", err)
	}
	if len(contents) > maxConnectText {
		return "", fmt.Errorf("a connection string is at most %d bytes", maxConnectText)
	}
	text := strings.TrimSuffix(strings.TrimSuffix(string(contents), "\n"), "\r")
	if text == "" {
		return "", errors.New("standard input is empty: expected a connection string")
	}
	return text, nil
}

// runConnect checks the server answers to the string, saves the connection,
// and opens it. The link names the connection; the secret stays in the store.
func runConnect(ctx context.Context, opts connectOptions, stdout, stderr io.Writer, deps connectDeps) error {
	invite, err := connection.ParseInvite(opts.text)
	endpoint := invite.Endpoint
	if err != nil {
		return errors.New("not a zero connection string: expected the host:port/credential that `" + buildidentity.Name() + " <path> --remote` prints\n" + serverCLIHint)
	}
	if opts.host != "" {
		host, err := connection.ParseHost(opts.host)
		if err != nil {
			return fmt.Errorf("--host: %w", err)
		}
		endpoint.Hosts = []string{host}
	}
	working, info, err := deps.probe(ctx, endpoint)
	if err != nil {
		return connectFailure(err, endpoint, opts.cliName)
	}
	if err := checkServerVersion(info, opts.cliName, stderr); err != nil {
		return err
	}
	path, err := deps.storePath()
	if err != nil {
		return err
	}
	saved := connection.Saved{
		ID:      working.Credential.ID(),
		Label:   info.Name,
		AddedAt: deps.now().UTC().Truncate(time.Second),
		TLS:     &connection.SavedTLS{Hosts: working.Hosts, Port: working.Port, Credential: working.Credential.Encode()},
	}
	if err := connection.NewStore(path).Put(saved); err != nil {
		return err
	}

	// The string's project opens directly; without one the window asks
	// which to open (decision 0153).
	target := desktopLink(saved.ID)
	if invite.Project != "" {
		target += "?" + url.Values{"project": {invite.Project}}.Encode()
	}
	link := hyperlink(target, deps.terminal(stdout) && deps.getenv("TERM") != "dumb")
	connected := func() {
		_, _ = fmt.Fprintf(stdout, "connected to %s (zero %s)\ndesktop: %s\n", info.Name, info.Version, link)
	}
	if opts.noOpen {
		connected()
		return nil
	}
	unavailable := func(notice string) error {
		_, _ = fmt.Fprintf(stderr, "%s\n%s", notice, opts.cliName.installHint(deps.goos))
		web, err := connection.Invite{Endpoint: working, Project: invite.Project}.WebURL()
		if err != nil {
			return err
		}
		_, _ = fmt.Fprintf(stdout, "connected to %s (zero %s)\nweb: %s\n", info.Name, info.Version, web)
		return nil
	}
	if deps.goos == "linux" {
		installed, err := deps.installed(ctx)
		if err != nil {
			return unavailable(fmt.Sprintf("could not detect the Zero app (%v)", err))
		}
		if !installed {
			return unavailable(desktopapp.ErrNotInstalled.Error())
		}
	}
	if err := deps.openApp(ctx, target); err != nil {
		if errors.Is(err, desktopapp.ErrNotInstalled) {
			return unavailable(desktopapp.ErrNotInstalled.Error())
		}
		return unavailable(fmt.Sprintf("could not open the Zero app (%v)", err))
	}
	connected()
	return nil
}

// connectFailure says which of the three things went wrong and what to do.
func connectFailure(err error, endpoint connection.TLS, name cliName) error {
	hosts := strings.Join(endpoint.Hosts, ", ")
	switch {
	case errors.Is(err, connection.ErrFingerprint):
		return fmt.Errorf("the server at %s has a different identity: its credential was rotated, or something else answers there. Run `%s <path> --remote` on it and use the new string\n%s", hosts, buildidentity.Name(), serverCLIHint)
	case errors.Is(err, connection.ErrToken):
		return fmt.Errorf("the server at %s refused this string's token. Run `%s <path> --remote` on it and use the new string\n%s", hosts, buildidentity.Name(), serverCLIHint)
	case errors.Is(err, connection.ErrUnreachable):
		return fmt.Errorf(`could not reach %s on port %d.
Check `+"`%s remote status`"+` on the server: it stops when no UI needs it, so `+"`%s <path> --remote`"+` may need to run again.
A firewall may block the port. To tunnel instead:
  ssh -L %d:localhost:%d <server>
  %s connect <string> --host localhost
%s`, hosts, endpoint.Port, buildidentity.Name(), buildidentity.Name(), endpoint.Port, endpoint.Port, name, serverCLIHint)
	}
	return err
}

// localRemoteInfo describes this build as a server describes itself.
func localRemoteInfo() contract.RemoteInfo {
	return contract.RemoteInfo{Protocol: daemon.ProtocolVersion, Version: version.Number(), Commit: version.Commit}
}

// checkServerVersion warns on stderr when the server runs another build, and
// refuses one that speaks another protocol (decision 0148).
func checkServerVersion(server contract.RemoteInfo, name cliName, stderr io.Writer) error {
	local := localRemoteInfo()
	compat := connection.Compare(local, server)
	warning := connection.VersionWarning(compat, local, server, name.String())
	if compat == connection.CompatIncompatible {
		return errors.New(warning)
	}
	if warning != "" {
		_, _ = fmt.Fprintf(stderr, "warning: %s\n", warning)
	}
	return nil
}
