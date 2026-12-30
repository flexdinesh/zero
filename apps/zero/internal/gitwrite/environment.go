package gitwrite

import (
	"bytes"
	"context"
	"io"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"
)

// repositoryVariables point git at another repository than the one it runs
// in; a hook or wrapper that started zero may have left them.
var repositoryVariables = []string{
	"GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
	"GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX",
	"GIT_LITERAL_PATHSPECS", "GIT_GLOB_PATHSPECS", "GIT_NOGLOB_PATHSPECS", "GIT_ICASE_PATHSPECS",
}

// prepare is the environment git runs with: base, nil being this process's,
// without another repository's variables, and never prompting.
func prepare(base []string) []string {
	if base == nil {
		base = os.Environ()
	}
	env := slices.DeleteFunc(slices.Clone(base), func(entry string) bool {
		name, _, _ := strings.Cut(entry, "=")
		return slices.Contains(repositoryVariables, name)
	})
	return append(env, "GIT_TERMINAL_PROMPT=0", "GIT_EDITOR=:")
}

const (
	loginTimeout = 5 * time.Second
	loginMarker  = "__zero_environment__"
)

// LoginEnvironment is this process's environment overlaid with the one the
// user's login shell sets up. A daemon keeps the environment of whatever
// started it, a desktop launcher included, where hooks may not find their
// tools nor signing its agent. A shell that fails or takes over loginTimeout
// leaves the process's own.
func LoginEnvironment(ctx context.Context) []string {
	base := os.Environ()
	shell := os.Getenv("SHELL")
	if shell == "" {
		return base
	}
	ctx, cancel := context.WithTimeout(ctx, loginTimeout)
	defer cancel()
	command := exec.CommandContext(ctx, shell, "-i", "-l", "-c", "printf "+loginMarker+"; command env -0; printf "+loginMarker)
	command.Dir = "/"
	var output bytes.Buffer
	command.Stdout = &output
	command.Stderr = io.Discard
	detach(command)
	command.WaitDelay = time.Second
	_ = command.Run()
	if ctx.Err() != nil {
		killGroup(command)
	}
	login, ok := parseEnvironment(output.String())
	if !ok {
		return base
	}
	return overlay(base, login)
}

// parseEnvironment reads the NUL-separated variables between two markers;
// shell startup files may print around them.
func parseEnvironment(output string) ([]string, bool) {
	_, rest, ok := strings.Cut(output, loginMarker)
	if !ok {
		return nil, false
	}
	// A variable's value cannot hold the marker's end alone: it follows a NUL.
	end := strings.LastIndex(rest, "\x00"+loginMarker)
	if end < 0 {
		return nil, false
	}
	return strings.Split(rest[:end], "\x00"), true
}

// shellVariables describe the shell that printed them.
var shellVariables = []string{"PWD", "OLDPWD", "SHLVL", "_"}

// overlay replaces base's variables with login's and adds the rest.
func overlay(base, login []string) []string {
	values := map[string]string{}
	var names []string
	set := func(entry string, skip []string) {
		name, value, ok := strings.Cut(entry, "=")
		if !ok || name == "" || slices.Contains(skip, name) {
			return
		}
		if _, seen := values[name]; !seen {
			names = append(names, name)
		}
		values[name] = value
	}
	for _, entry := range base {
		set(entry, nil)
	}
	for _, entry := range login {
		set(entry, shellVariables)
	}
	result := make([]string, len(names))
	for i, name := range names {
		result[i] = name + "=" + values[name]
	}
	return result
}
