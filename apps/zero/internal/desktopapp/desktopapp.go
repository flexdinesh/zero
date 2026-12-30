// Package desktopapp detects the Zero app and opens zero:// URLs
// in it through the operating system's URL handler.
package desktopapp

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"github.com/flexdinesh/zero/pkg/buildidentity"
)

// ErrNotInstalled reports that no zero:// handler is registered.
var ErrNotInstalled = errors.New("the " + buildidentity.DisplayName() + " app is not installed")

// launchWait bounds how long Open waits for xdg-open to report failure.
const launchWait = 3 * time.Second

// runner executes commands.
type runner interface {
	// Run runs a command and returns its standard output.
	Run(ctx context.Context, name string, args ...string) ([]byte, error)
	// Launch starts a command detached from the terminal. It returns the
	// command's exit error if it ends within the runner's wait; a command
	// still running then counts as launched.
	Launch(name string, args ...string) error
}

type execRunner struct {
	wait time.Duration
}

func (execRunner) Run(ctx context.Context, name string, args ...string) ([]byte, error) {
	return exec.CommandContext(ctx, name, args...).Output()
}

// Launch exists because xdg-open without a recognized desktop environment
// runs the handler in the foreground: waiting would tie the app to the
// terminal, and the terminal's signals would reach it.
func (r execRunner) Launch(name string, args ...string) error {
	command := exec.Command(name, args...)
	command.SysProcAttr = detached()
	if err := command.Start(); err != nil {
		return err
	}
	exited := make(chan error, 1)
	go func() { exited <- command.Wait() }()
	timer := time.NewTimer(r.wait)
	defer timer.Stop()
	select {
	case err := <-exited:
		return err
	case <-timer.C:
		return nil
	}
}

// Installed reports whether the desktop app handles zero:// URLs. On Linux
// it asks xdg-mime for the x-scheme-handler/zero default; on macOS it is
// always true, since only open can tell; elsewhere it is false.
func Installed(ctx context.Context) (bool, error) {
	return installed(ctx, runtime.GOOS, execRunner{wait: launchWait})
}

// Open opens url, a zero:// URL, in the desktop app. A missing handler
// wraps ErrNotInstalled.
func Open(ctx context.Context, url string) error {
	return open(ctx, url, runtime.GOOS, execRunner{wait: launchWait})
}

func installed(ctx context.Context, goos string, run runner) (bool, error) {
	switch goos {
	case "darwin":
		return true, nil
	case "linux":
		output, err := run.Run(ctx, "xdg-mime", "query", "default", "x-scheme-handler/"+buildidentity.Name())
		if errors.Is(err, exec.ErrNotFound) {
			return false, nil
		}
		if err != nil {
			return false, fmt.Errorf("query %s:// handler: %w", buildidentity.Name(), err)
		}
		return strings.TrimSpace(string(output)) != "", nil
	default:
		return false, nil
	}
}

func open(ctx context.Context, url, goos string, run runner) error {
	switch goos {
	case "darwin":
		_, err := run.Run(ctx, "open", url)
		// open exits non-zero when no application handles the scheme.
		var exit interface{ ExitCode() int }
		if errors.As(err, &exit) {
			return fmt.Errorf("%w (open %s: %v)", ErrNotInstalled, url, err)
		}
		if err != nil {
			return fmt.Errorf("open %s: %w", url, err)
		}
		return nil
	case "linux":
		ok, err := installed(ctx, goos, run)
		if err != nil {
			return err
		}
		if !ok {
			return ErrNotInstalled
		}
		if err := run.Launch("xdg-open", url); err != nil {
			return fmt.Errorf("xdg-open %s: %w", url, err)
		}
		return nil
	default:
		return ErrNotInstalled
	}
}

const (
	releasesURL = "https://github.com/flexdinesh/zero/releases"
	docsURL     = "https://github.com/flexdinesh/zero/blob/main/apps/site/src/pages/docs/getting-started.mdx#desktop-app"
	// installScript installs the CLI and the app from the latest release
	// (decision 0101).
	installScript = "curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh"
)

// InstallHint returns install instructions for the desktop app on goos.
func InstallHint(goos string) string {
	footer := "  `" + buildidentity.Name() + " browser` serves in a web browser instead.\n" +
		"  docs: " + docsURL + "\n"
	if buildidentity.Channel == "dev" && (goos == "darwin" || goos == "linux") {
		return "  install the Zero Dev app:\n    curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install-dev.sh | sh\n" + footer
	}
	switch goos {
	case "darwin":
		return "  install the Zero app:\n" +
			"    " + installScript + "\n" +
			"  or by hand:\n" +
			"    1. download zero-app_<version>_darwin_<arm64|amd64>.zip from " + releasesURL + "\n" +
			"    2. move Zero.app to Applications\n" +
			"    3. the installer signs and verifies the app on this Mac; for manual installation follow the desktop docs below\n" +
			footer
	case "linux":
		return "  install the Zero app (needs WebKitGTK 4.1):\n" +
			"    " + installScript + "\n" +
			"  the script registers zero:// links; a hand-unpacked zero-app_<version>_linux_<amd64|arm64>.tar.gz from\n" +
			"  " + releasesURL + " does not.\n" +
			footer
	default:
		return "  the Zero app is not available on this OS.\n"
	}
}
