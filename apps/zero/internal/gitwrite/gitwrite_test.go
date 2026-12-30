//go:build unix

package gitwrite

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// repository is a git repository with one commit, isolated from the host's
// git configuration.
func repository(t *testing.T) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	dir := t.TempDir()
	git(t, dir, "init", "-q", "-b", "main")
	git(t, dir, "config", "user.name", "zero")
	git(t, dir, "config", "user.email", "zero@example.com")
	write(t, dir, "a.txt", "one\n")
	git(t, dir, "add", ".")
	git(t, dir, "commit", "-qm", "first")
	return dir
}

func git(t *testing.T, dir string, args ...string) string {
	t.Helper()
	command := exec.Command("git", args...)
	command.Dir = dir
	output, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, output)
	}
	return strings.TrimRight(string(output), "\n")
}

func write(t *testing.T, dir, name, content string) {
	t.Helper()
	name = filepath.Join(dir, name)
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func hook(t *testing.T, dir, name, script string) {
	t.Helper()
	path := filepath.Join(dir, ".git", "hooks", name)
	write(t, dir, filepath.Join(".git", "hooks", name), "#!/bin/sh\n"+script)
	if err := os.Chmod(path, 0o755); err != nil {
		t.Fatal(err)
	}
}

// Names that look like pathspecs stage only themselves, and deletions stage.
func TestStageAndUnstageTakeLiteralPaths(t *testing.T) {
	dir := repository(t)
	runner := &Git{}
	ctx := context.Background()
	write(t, dir, "*.txt", "star\n")
	write(t, dir, "b [x]\nnew.txt", "odd\n")
	write(t, dir, "other.txt", "other\n")
	if err := os.Remove(filepath.Join(dir, "a.txt")); err != nil {
		t.Fatal(err)
	}
	paths := []string{"*.txt", "b [x]\nnew.txt", "a.txt"}
	if err := runner.Stage(ctx, dir, paths); err != nil {
		t.Fatal(err)
	}
	if got := git(t, dir, "diff", "--cached", "--name-status", "-z", "--no-renames"); got != "A\x00*.txt\x00D\x00a.txt\x00A\x00b [x]\nnew.txt\x00" {
		t.Errorf("staged = %q", got)
	}
	if err := runner.Unstage(ctx, dir, paths[:1]); err != nil {
		t.Fatal(err)
	}
	if got := git(t, dir, "diff", "--cached", "--name-only", "-z", "--no-renames"); got != "a.txt\x00b [x]\nnew.txt\x00" {
		t.Errorf("after unstaging one, staged = %q", got)
	}
}

func TestCommitKeepsHashLinesAndUndoKeepsChangesStaged(t *testing.T) {
	dir := repository(t)
	runner := &Git{}
	ctx := context.Background()
	first := git(t, dir, "rev-parse", "HEAD")
	write(t, dir, "a.txt", "two\n")
	if err := runner.Stage(ctx, dir, []string{"a.txt"}); err != nil {
		t.Fatal(err)
	}
	if _, _, err := runner.Commit(ctx, dir, Commit{Message: "#12 second\n\nBody\n", SignOff: true}); err != nil {
		t.Fatal(err)
	}
	if got := git(t, dir, "log", "-1", "--format=%B"); got != "#12 second\n\nBody\n\nSigned-off-by: zero <zero@example.com>" {
		t.Errorf("message = %q", got)
	}
	second := git(t, dir, "rev-parse", "HEAD")
	if err := runner.Undo(ctx, dir, first, first); err == nil {
		t.Error("Undo of a commit that is not HEAD succeeded")
	}
	if err := runner.Undo(ctx, dir, second, first); err != nil {
		t.Fatal(err)
	}
	if head, staged := git(t, dir, "rev-parse", "HEAD"), git(t, dir, "diff", "--cached", "--name-only"); head != first || staged != "a.txt" {
		t.Errorf("after Undo, HEAD = %s, staged %q; want %s, a.txt", head, staged, first)
	}
	if err := runner.Undo(ctx, dir, first, ""); err != nil {
		t.Fatal(err)
	}
	if staged := git(t, dir, "diff", "--cached", "--name-only"); staged != "a.txt" {
		t.Errorf("after undoing the first commit, staged = %q", staged)
	}
}

func TestCommitReportsWhatAHookPrinted(t *testing.T) {
	dir := repository(t)
	hook(t, dir, "pre-commit", `printf '\033[31mlint\033[0m: 1 problem\n'; printf 'a\rb\n' >&2; exit 1`)
	write(t, dir, "a.txt", "two\n")
	git(t, dir, "add", ".")
	_, _, err := (&Git{}).Commit(context.Background(), dir, Commit{Message: "x\n"})
	var failure *Failure
	if !errors.As(err, &failure) || failure.Output != "lint: 1 problem\nb" {
		t.Errorf("Commit = %v; want the hook's plain output", err)
	}
}

// Cancelling ends the hook's children too, and leaves no lock behind.
func TestCancelStopsHooks(t *testing.T) {
	dir := repository(t)
	hook(t, dir, "pre-commit", `echo started > .git/started; sleep 60; echo finished > .git/finished`)
	write(t, dir, "a.txt", "two\n")
	git(t, dir, "add", ".")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, _, err := (&Git{}).Commit(ctx, dir, Commit{Message: "x\n"})
		done <- err
	}()
	for deadline := time.Now().Add(10 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		if _, err := os.Stat(filepath.Join(dir, ".git", "started")); err == nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the hook did not start")
		}
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("Commit = %v; want cancelled", err)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("Commit outlived its cancellation")
	}
	if _, err := os.Stat(filepath.Join(dir, ".git", "index.lock")); err == nil {
		t.Error("index.lock was left behind")
	}
	if got := git(t, dir, "rev-list", "--count", "HEAD"); got != "1" {
		t.Errorf("commits = %s; want 1", got)
	}
}

func TestStageWaitsOutALockThenReportsBusy(t *testing.T) {
	dir := repository(t)
	write(t, dir, "a.txt", "two\n")
	lock := filepath.Join(dir, ".git", "index.lock")
	write(t, dir, ".git/index.lock", "")
	if err := (&Git{}).Stage(context.Background(), dir, []string{"a.txt"}); !errors.Is(err, ErrBusy) {
		t.Errorf("Stage under a lock = %v; want ErrBusy", err)
	}
	timer := time.AfterFunc(lockDelay, func() { _ = os.Remove(lock) })
	defer timer.Stop()
	if err := (&Git{}).Stage(context.Background(), dir, []string{"a.txt"}); err != nil {
		t.Errorf("Stage after the lock went = %v", err)
	}
}

func TestHasIdentity(t *testing.T) {
	dir := repository(t)
	if !(&Git{}).HasIdentity(context.Background(), dir) {
		t.Error("HasIdentity = false with a configured author")
	}
	git(t, dir, "config", "--unset", "user.name")
	git(t, dir, "config", "--unset", "user.email")
	git(t, dir, "config", "user.useConfigOnly", "true")
	if (&Git{}).HasIdentity(context.Background(), dir) {
		t.Error("HasIdentity = true without an author")
	}
}

func TestSupportedVersions(t *testing.T) {
	for output, want := range map[string]bool{
		"git version 2.56.1\n":                 true,
		"git version 2.39.5 (Apple Git-154)\n": true,
		"git version 2.26.0.windows.1\n":       true,
		"git version 2.25.4\n":                 false,
		"git version 1.99\n":                   false,
		"git version 3.0.0\n":                  true,
		"nonsense":                             false,
	} {
		if got := supported(output); got != want {
			t.Errorf("supported(%q) = %v", output, got)
		}
	}
}

// The login shell's variables win, startup noise is ignored, and a shell
// that fails leaves this process's environment.
func TestLoginEnvironment(t *testing.T) {
	dir := t.TempDir()
	shell := filepath.Join(dir, "shell")
	write(t, dir, "shell", "#!/bin/sh\necho welcome\nexport FROM_LOGIN='two\nlines' PWD=/elsewhere\nwhile [ \"$1\" != -c ]; do shift; done\neval \"$2\"\n")
	if err := os.Chmod(shell, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("SHELL", shell)
	t.Setenv("KEPT", "kept")
	t.Setenv("PWD", dir)
	env := LoginEnvironment(context.Background())
	for _, want := range []string{"FROM_LOGIN=two\nlines", "KEPT=kept", "PWD=" + dir} {
		found := false
		for _, entry := range env {
			found = found || entry == want
		}
		if !found {
			t.Errorf("environment lacks %q", want)
		}
	}
	t.Setenv("SHELL", "/bin/false")
	if env := LoginEnvironment(context.Background()); len(env) != len(os.Environ()) {
		t.Errorf("a failing shell gave %d variables; want this process's %d", len(env), len(os.Environ()))
	}
}

func TestPrepareDropsAnotherRepositorysVariables(t *testing.T) {
	env := prepare([]string{"GIT_DIR=/x", "GIT_INDEX_FILE=/y", "PATH=/bin", "GIT_SSH_COMMAND=ssh"})
	if got := strings.Join(env, " "); got != "PATH=/bin GIT_SSH_COMMAND=ssh GIT_TERMINAL_PROMPT=0 GIT_EDITOR=:" {
		t.Errorf("prepare = %q", got)
	}
}
