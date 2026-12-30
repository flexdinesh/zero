package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/flexdinesh/zero/internal/mcp"
	"github.com/flexdinesh/zero/pkg/contract"
)

// waitOptions waits as `zero feedback wait` does in opts's store.
func waitOptions(opts feedbackOptions, timeout, quiet time.Duration) feedbackOptions {
	opts.cliName, opts.timeout, opts.quiet = "zero", timeout, quiet
	return opts
}

// exitCode is the status zero exits with for err: 0, ExitError's, else 1.
func exitCode(err error) int {
	var exit *ExitError
	switch {
	case err == nil:
		return 0
	case errors.As(err, &exit):
		return exit.Code
	}
	return 1
}

func TestFeedbackWaitTimesOutWithNothingYet(t *testing.T) {
	root, _ := publishRepo(t)
	opts := waitOptions(testFeedbackOptions(t, root), 50*time.Millisecond, 0)

	// A branch without feedback is waited on, then reported as nothing yet.
	stdout, _, err := runFeedback(t, waitFeedback, opts, "")
	if exitCode(err) != 2 || stdout != "Nothing yet: no threads awaited you within 50ms.\nWait again: zero feedback wait\n" {
		t.Fatalf("wait = %q, exit %d (%v)", stdout, exitCode(err), err)
	}

	// --json prints show's shape, with no threads, and still exits 2.
	userThread(t, opts, root, []int{1, 1}, "Rename it.")
	show, _, _ := runFeedback(t, showFeedback, opts, "")
	id := strings.TrimPrefix(strings.SplitN(show, "\n", 2)[0], "# Feedback ")
	if _, _, err := runFeedback(t, replyFeedback, feedbackOptions{feedbackDir: opts.feedbackDir, socket: opts.socket, getwd: opts.getwd, message: "Done.", hasMessage: true, resolve: true}, "", id, "1"); err != nil {
		t.Fatal(err)
	}
	asJSON := opts
	asJSON.json = true
	stdout, _, err = runFeedback(t, waitFeedback, asJSON, "", id)
	var shown contract.Feedback
	if exitCode(err) != 2 || json.Unmarshal([]byte(stdout), &shown) != nil || shown.ID != id || len(shown.Threads) != 0 {
		t.Errorf("wait --json = %s, exit %d (%v)", stdout, exitCode(err), err)
	}
	stdout, _, err = runFeedback(t, waitFeedback, opts, "", id)
	if exitCode(err) != 2 || !strings.HasSuffix(stdout, "Wait again: zero feedback wait "+id+"\n") {
		t.Errorf("wait %s = %q, %v", id, stdout, err)
	}
}

func TestFeedbackWaitPrintsWhatShowPrints(t *testing.T) {
	root, _ := publishRepo(t)
	opts := waitOptions(testFeedbackOptions(t, root), 10*time.Second, 0)

	type result struct {
		stdout string
		err    error
	}
	done := make(chan result, 1)
	go func() {
		stdout, _, err := runFeedback(t, waitFeedback, opts, "")
		done <- result{stdout, err}
	}()
	select {
	case got := <-done:
		t.Fatalf("wait returned before any feedback: %q, %v", got.stdout, got.err)
	case <-time.After(200 * time.Millisecond):
	}
	userThread(t, opts, root, []int{1, 1}, "Rename the **heading**.")
	var got result
	select {
	case got = <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("wait did not return after the user's thread")
	}
	show, _, err := runFeedback(t, showFeedback, opts, "")
	if got.err != nil || err != nil || got.stdout != show || !strings.Contains(show, "## Thread 1 · open · doc.md:1\n") {
		t.Fatalf("wait =\n%s(%v)\nwant show's\n%s", got.stdout, got.err, show)
	}

	// Threads already awaiting, written before the quiet window, return at
	// once; --json and --all print as show does.
	all := opts
	all.json, all.all, all.quiet = true, true, time.Nanosecond
	stdout, _, err := runFeedback(t, waitFeedback, all, "")
	showAll, _, _ := runFeedback(t, showFeedback, all, "")
	if err != nil || stdout != showAll {
		t.Errorf("wait --json --all = %s, %v; want %s", stdout, err, showAll)
	}
}

func TestFeedbackWaitShowsAwaitingThreadsWhenTheTimeoutCutsTheQuietWindow(t *testing.T) {
	root, _ := publishRepo(t)
	opts := waitOptions(testFeedbackOptions(t, root), 100*time.Millisecond, time.Hour)
	userThread(t, opts, root, []int{1, 1}, "Rename it.")
	stdout, _, err := runFeedback(t, waitFeedback, opts, "")
	if err != nil || !strings.Contains(stdout, "## Thread 1 · open · doc.md:1\n") {
		t.Errorf("wait inside the quiet window at its timeout = %q, %v", stdout, err)
	}
}

func TestFeedbackWaitErrors(t *testing.T) {
	root, _ := publishRepo(t)
	opts := waitOptions(testFeedbackOptions(t, root), time.Minute, 0)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	var stdout, stderr bytes.Buffer
	if err := waitFeedback(ctx, opts, nil, nil, &stdout, &stderr); err == nil || err.Error() != "stopped waiting for feedback" || exitCode(err) != 1 {
		t.Errorf("cancelled wait = %v", err)
	}
	if _, _, err := runFeedback(t, waitFeedback, opts, "", "fb-zzzzzz"); err == nil || !strings.Contains(err.Error(), "no feedback fb-zzzzzz") {
		t.Errorf("wait for an unknown ID = %v", err)
	}
	for _, bad := range []feedbackOptions{waitOptions(opts, -time.Second, 0), waitOptions(opts, time.Second, -time.Second)} {
		if _, _, err := runFeedback(t, waitFeedback, bad, ""); err == nil || exitCode(err) != 1 {
			t.Errorf("wait --timeout %s --quiet %s = %v", bad.timeout, bad.quiet, err)
		}
	}
}

func TestMCPFeedbackWait(t *testing.T) {
	root, _ := publishRepo(t)
	opts := testMCPOptions(t, root)
	session := connectMCP(t, opts)

	text, failed, result := callMCP(t, session, mcp.ToolFeedbackWait, map[string]any{"timeout": 1, "quiet": 0})
	if failed || text != "Nothing yet: no threads awaited you within 1 second.\nWait again: call feedback_wait with the same arguments\n" {
		t.Errorf("feedback_wait with nothing = %q, failed %v", text, failed)
	}
	if structured, err := json.Marshal(result.StructuredContent); err != nil || !strings.Contains(string(structured), `"threads":[]`) {
		t.Errorf("feedback_wait structured = %s, %v", structured, err)
	}

	userThread(t, feedbackOptions{feedbackDir: opts.feedbackDir}, root, []int{1, 1}, "Rename it.")
	shown, _, _ := callMCP(t, session, mcp.ToolFeedbackShow, map[string]any{})
	text, failed, _ = callMCP(t, session, mcp.ToolFeedbackWait, map[string]any{"quiet": 0})
	if failed || text != shown || !strings.Contains(text, "Reply: feedback_reply {") {
		t.Errorf("feedback_wait = %q, failed %v; want feedback_show's %q", text, failed, shown)
	}

	for want, arguments := range map[string]map[string]any{
		"timeout must be 1 to 600 seconds, not 0":   {"timeout": 0},
		"timeout must be 1 to 600 seconds, not 601": {"timeout": 601},
		"quiet must be 0 or more seconds, not -1":   {"quiet": -1},
	} {
		if text, failed, _ := callMCP(t, session, mcp.ToolFeedbackWait, arguments); !failed || text != want {
			t.Errorf("feedback_wait %v = %q, failed %v; want %q", arguments, text, failed, want)
		}
	}
}
