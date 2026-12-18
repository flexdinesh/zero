// Package gitwrite changes a checkout's index and HEAD with the git binary
// (decision 0209): hooks, signing, filters, and the reflog are git's own.
// Reads stay in internal/git. It knows absolute directories and repository
// paths; no HTTP, projects, or policy.
package gitwrite

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"
)

var (
	// ErrNoGit reports a machine without a usable git.
	ErrNoGit = errors.New("git is not installed")
	// ErrOldGit reports a git before MinimumVersion.
	ErrOldGit = errors.New("git is older than " + MinimumVersion)
	// ErrBusy reports that another git process holds the index or a ref.
	ErrBusy = errors.New("another git process is using the repository")
)

// MinimumVersion reads paths from standard input in add and reset.
const MinimumVersion = "2.26"

const (
	// outputLimit is how much of a command's output is kept, from its end.
	outputLimit = 64 << 10
	// stopDelay is how long a cancelled command and its hooks get to end.
	stopDelay = 5 * time.Second
	// lockRetries and lockDelay wait out another process's index lock.
	lockRetries = 5
	lockDelay   = 120 * time.Millisecond
)

// Failure is a git command that ran and refused.
type Failure struct {
	// Output is the end of what git and its hooks printed, as plain text.
	Output    string
	Truncated bool
	err       error
}

func (f *Failure) Error() string {
	if f.Output != "" {
		return f.Output
	}
	return f.err.Error()
}

func (f *Failure) Unwrap() error { return f.err }

// Git runs the git binary. Its zero value uses this process's environment.
type Git struct {
	// Environment returns the variables git and its hooks run with; nil uses
	// this process's. It is called once, before the first write.
	Environment func(context.Context) []string

	once sync.Once
	env  []string

	mu   sync.Mutex
	path string
}

// environment resolves Environment once.
func (g *Git) environment(ctx context.Context) []string {
	g.once.Do(func() {
		resolve := g.Environment
		if resolve == nil {
			resolve = func(context.Context) []string { return nil }
		}
		g.env = prepare(resolve(context.WithoutCancel(ctx)))
	})
	return g.env
}

// Warm resolves the environment ahead of the first write.
func (g *Git) Warm() { go g.environment(context.Background()) }

// Check finds git: ErrNoGit, ErrOldGit, or nil. It remembers a usable one.
func (g *Git) Check(ctx context.Context) error {
	_, err := g.find(ctx)
	return err
}

func (g *Git) find(ctx context.Context) (string, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.path != "" {
		return g.path, nil
	}
	path, err := exec.LookPath("git")
	if err != nil {
		return "", ErrNoGit
	}
	// Apple's stub asks to install the command line tools when they are
	// missing; xcode-select says so without a dialog.
	if runtime.GOOS == "darwin" && path == "/usr/bin/git" && exec.CommandContext(ctx, "/usr/bin/xcode-select", "-p").Run() != nil {
		return "", ErrNoGit
	}
	output, err := exec.CommandContext(ctx, path, "version").Output()
	if err != nil {
		return "", ErrNoGit
	}
	if !supported(string(output)) {
		return "", ErrOldGit
	}
	g.path = path
	return path, nil
}

// supported reads `git version 2.39.5 (Apple Git-154)`.
func supported(output string) bool {
	fields := strings.Fields(output)
	if len(fields) < 3 {
		return false
	}
	want := strings.SplitN(MinimumVersion, ".", 2)
	got := strings.SplitN(fields[2], ".", 3)
	if len(got) < 2 {
		return false
	}
	for i := range want {
		a, errA := strconv.Atoi(got[i])
		b, errB := strconv.Atoi(want[i])
		if errA != nil || errB != nil || a != b {
			return errA == nil && errB == nil && a > b
		}
	}
	return true
}

// HasIdentity reports that git knows the author and committer in dir.
func (g *Git) HasIdentity(ctx context.Context, dir string) bool {
	path, err := g.find(ctx)
	if err != nil {
		return false
	}
	for _, name := range []string{"GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"} {
		command := exec.CommandContext(ctx, path, "var", name)
		command.Dir = dir
		command.Env = prepare(nil)
		if command.Run() != nil {
			return false
		}
	}
	return true
}

// Stage makes the index hold the worktree's content of paths, deletions
// included.
func (g *Git) Stage(ctx context.Context, dir string, paths []string) error {
	return g.paths(ctx, dir, paths, "add", "--all")
}

// Unstage makes the index hold HEAD's content of paths.
func (g *Git) Unstage(ctx context.Context, dir string, paths []string) error {
	return g.paths(ctx, dir, paths, "reset", "--quiet")
}

// paths runs a command over literal paths, waiting out an index lock.
func (g *Git) paths(ctx context.Context, dir string, paths []string, args ...string) error {
	args = append([]string{"--literal-pathspecs"}, args...)
	args = append(args, "--pathspec-from-file=-", "--pathspec-file-nul")
	input := strings.Join(paths, "\x00") + "\x00"
	var err error
	for attempt := range lockRetries {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(lockDelay):
			}
		}
		if _, _, err = g.run(ctx, dir, input, args...); !errors.Is(err, ErrBusy) {
			return err
		}
	}
	return err
}

// Commit is one commit's message and flags.
type Commit struct {
	Message string
	Amend   bool
	SignOff bool
}

// Commit commits the index. Cancelling ctx stops git and its hooks. It
// returns the end of their output, and whether its start was dropped.
func (g *Git) Commit(ctx context.Context, dir string, commit Commit) (string, bool, error) {
	args := []string{"commit", "--file=-", "--cleanup=whitespace"}
	if commit.Amend {
		args = append(args, "--amend")
	}
	if commit.SignOff {
		args = append(args, "--signoff")
	}
	return g.run(ctx, dir, commit.Message, args...)
}

// Undo moves HEAD's branch from the commit hash back to previous, "" being
// before the first commit, and leaves the index and worktree alone. It fails
// when HEAD is no longer hash.
func (g *Git) Undo(ctx context.Context, dir, hash, previous string) error {
	args := []string{"update-ref", "-m", "zero: undo commit"}
	if previous == "" {
		args = append(args, "-d", "HEAD", hash)
	} else {
		args = append(args, "HEAD", previous, hash)
	}
	_, _, err := g.run(ctx, dir, "", args...)
	return err
}

// run runs git in dir in its own session, so nothing can prompt in a
// terminal, and stops its whole process group when ctx ends.
func (g *Git) run(ctx context.Context, dir, input string, args ...string) (string, bool, error) {
	path, err := g.find(ctx)
	if err != nil {
		return "", false, err
	}
	command := exec.CommandContext(ctx, path, args...)
	command.Dir = dir
	command.Env = g.environment(ctx)
	command.Stdin = strings.NewReader(input)
	output := &tail{limit: outputLimit}
	command.Stdout = output
	command.Stderr = output
	detach(command)
	command.WaitDelay = stopDelay
	err = command.Run()
	if ctx.Err() != nil {
		killGroup(command)
	}
	text, truncated := output.text()
	// Processes a hook left behind may hold the output open after git ended.
	if errors.Is(err, exec.ErrWaitDelay) && ctx.Err() == nil {
		err = nil
	}
	switch {
	case err == nil:
		return text, truncated, nil
	case ctx.Err() != nil:
		return text, truncated, ctx.Err()
	case strings.Contains(text, ".lock': File exists"):
		return text, truncated, fmt.Errorf("%w: %s", ErrBusy, text)
	}
	return text, truncated, &Failure{Output: text, Truncated: truncated, err: err}
}

// tail keeps the end of what is written to it. os/exec writes it from one
// goroutine.
type tail struct {
	limit   int
	buffer  bytes.Buffer
	dropped bool
}

func (t *tail) Write(p []byte) (int, error) {
	t.buffer.Write(p)
	if extra := t.buffer.Len() - t.limit; extra > t.limit {
		t.buffer.Next(extra)
		t.dropped = true
	}
	return len(p), nil
}

func (t *tail) text() (string, bool) {
	if extra := t.buffer.Len() - t.limit; extra > 0 {
		t.buffer.Next(extra)
		t.dropped = true
	}
	return plain(t.buffer.String()), t.dropped
}

// plain is terminal output as it would last read: no escape sequences, and
// only the final state of a line rewritten with carriage returns.
func plain(text string) string {
	var out strings.Builder
	for i := 0; i < len(text); i++ {
		switch c := text[i]; {
		case c == 0x1b:
			i = skipEscape(text, i)
		case c < 0x20 && c != '\n' && c != '\t' && c != '\r', c == 0x7f:
		default:
			out.WriteByte(c)
		}
	}
	lines := strings.Split(strings.ToValidUTF8(out.String(), "\uFFFD"), "\n")
	for i, line := range lines {
		line = strings.TrimRight(line, "\r")
		lines[i] = strings.TrimRight(line[strings.LastIndexByte(line, '\r')+1:], " \t")
	}
	return strings.Trim(strings.Join(lines, "\n"), "\n")
}

// skipEscape returns the last index of the escape sequence at start.
func skipEscape(text string, start int) int {
	if start+1 >= len(text) {
		return start
	}
	switch text[start+1] {
	case '[':
		for i := start + 2; i < len(text); i++ {
			if text[i] >= 0x40 && text[i] <= 0x7e {
				return i
			}
		}
		return len(text)
	case ']':
		for i := start + 2; i < len(text); i++ {
			if text[i] == 0x07 {
				return i
			}
			if text[i] == 0x1b && i+1 < len(text) && text[i+1] == '\\' {
				return i + 1
			}
		}
		return len(text)
	}
	return start + 1
}
