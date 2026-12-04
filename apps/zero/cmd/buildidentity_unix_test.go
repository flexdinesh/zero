//go:build darwin || linux

package cmd

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/pkg/client"
)

// Build the second CLI with its actual link stamp. An alias for the stable
// executable must still start the stable daemon.
func TestStableAndDevServeIndependently(t *testing.T) {
	devCLI := filepath.Join(t.TempDir(), "my-dev")
	build := exec.CommandContext(t.Context(), "go", "build", "-o", devCLI, "-ldflags", "-X github.com/flexdinesh/zero/pkg/buildidentity.Channel=dev", "..")
	if output, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build dev CLI: %v\n%s", err, output)
	}
	// A short path keeps both default sockets inside the test directory on
	// macOS too, including when the host's normal TMPDIR is long.
	runDir, err := os.MkdirTemp("/tmp", "zero-channels-")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(runDir) })
	env := []string{"HOME=" + t.TempDir(), "TMPDIR=" + runDir, "XDG_RUNTIME_DIR=" + runDir,
		"XDG_CACHE_HOME=" + t.TempDir(), "XDG_CONFIG_HOME=" + t.TempDir(), "XDG_STATE_HOME=" + t.TempDir()}
	stable := installedCLI(t, "my-stable")
	dev := invokeCLI(t, devCLI)
	if got := dev(env, "--version"); got.err != nil || !strings.HasPrefix(got.stdout, "zero-dev ") {
		t.Fatalf("dev version: %+v", got)
	}
	if got := dev(env, "mcp", "config", "--agent", "claude", "--container", "demo"); got.err != nil || got.stdout != "claude mcp add --scope user zero-dev -- docker exec -i demo /tmp/.zero-dev/zero-dev mcp\n" {
		t.Fatalf("dev sandbox agent configuration: %+v", got)
	}
	if got := dev(env, "update", "--check"); got.err != nil || !strings.Contains(got.stdout, "install-dev.sh") || !strings.Contains(got.stdout, "--name my-dev") || strings.Contains(got.stdout, "/install.sh") {
		t.Fatalf("dev update: %+v", got)
	}

	project, _ := publishRepo(t)
	if got := dev(env, "feedback", "comment", "--project", project, "--path", "doc.md", "-m", "Dev review"); got.err != nil {
		t.Fatalf("dev comment: %+v", got)
	}
	if got := stable(env, "feedback", "list", "--project", project); got.err != nil || !strings.Contains(got.stdout, "No feedback") {
		t.Fatalf("stable feedback on the same checkout: %+v", got)
	}

	for _, install := range []struct {
		name, reportedCLI string
		invoke            func([]string, ...string) cliResult
	}{
		{"zero", "", stable},
		{"zero-dev", "zero-dev", dev},
	} {
		out := install.invoke(env, "daemon", "ensure", "--json", "--idle-exit", "2m")
		if out.err != nil {
			t.Fatalf("%s ensure: %v %s", install.name, out.err, out.stderr)
		}
		t.Cleanup(func() { install.invoke(env, "daemon", "stop") })
		var status daemon.Status
		if err := json.Unmarshal([]byte(out.stdout), &status); err != nil {
			t.Fatal(err)
		}
		if status.Socket != filepath.Join(runDir, install.name, "daemon.sock") || len(status.Roots) != 0 {
			t.Fatalf("%s started with socket %q and roots %v", install.name, status.Socket, status.Roots)
		}
		api := client.NewUnix(status.Socket)
		root, err := filepath.EvalSymlinks(t.TempDir())
		if err != nil {
			t.Fatal(err)
		}
		started := install.invoke(env, root, "--remote", "--host", "127.0.0.1", "--port", "0", "--no-copy")
		if started.err != nil || !strings.HasPrefix(strings.TrimSpace(started.stdout), install.name+" ") {
			t.Fatalf("%s remote start: %v %s", install.name, started.err, started.stderr)
		}
		invite := printedInvite(t, install.name, started.stdout)
		connected := install.invoke(env, "connect", "--no-open", invite)
		if connected.err != nil || !strings.Contains(connected.stdout, "desktop: "+install.name+"://r-") {
			t.Fatalf("%s connect: %+v", install.name, connected)
		}
		projects, err := api.Projects(t.Context())
		if err != nil || projects.CLIName != install.reportedCLI || len(projects.Roots) != 1 || projects.Roots[0].Path != root {
			t.Fatalf("%s projects: %+v, %v", install.name, projects, err)
		}
	}
	if got := dev(env, "daemon", "stop"); got.err != nil || got.stdout != "stopped\n" {
		t.Fatalf("dev stop: %+v", got)
	}
	if got := stable(env, "daemon", "status", "--json"); got.err != nil {
		t.Fatalf("stable status after dev stopped: %+v", got)
	}
}
