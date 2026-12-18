package client_test

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/contract"
)

// committing readies a repository fixture the git binary may commit in.
func committing(t *testing.T) (repoFixture, func(args ...string) string) {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("XDG_CONFIG_HOME", "")
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")
	f := newRepoFixture(t)
	git := func(args ...string) string {
		t.Helper()
		command := exec.Command("git", args...)
		command.Dir = f.root
		output, err := command.CombinedOutput()
		if err != nil {
			t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, output)
		}
		return strings.TrimSpace(string(output))
	}
	git("config", "user.name", "zero")
	git("config", "user.email", "zero@example.com")
	return f, git
}

// Each transport stages, commits, and undoes over the last one's result.
func TestCommittingParityAcrossTransports(t *testing.T) {
	f, git := committing(t)
	ctx := context.Background()
	for _, transport := range f.transports {
		c := transport.client
		if _, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "Nothing", Head: f.feature}); codeOf(err) != contract.CodeNothingStaged {
			t.Errorf("%s: Commit with nothing staged = %v", transport.name, err)
		}
		changes, err := c.Stage(ctx, contract.StageRequest{Project: f.root, Paths: []string{"README.md"}, Stage: true})
		if err != nil || changes.Staged != 1 || len(changes.Files) != 2 || changes.Files[0].Stage != contract.StageAll || changes.Files[1].Stage != contract.StageNone {
			t.Fatalf("%s: Stage = %+v, %v", transport.name, changes, err)
		}
		if _, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "Stale", Head: f.feature, StagedRevision: "other"}); kindOf(err) != contract.KindConflict || codeOf(err) != contract.CodeStagedChanged {
			t.Errorf("%s: Commit over other staged changes = %v", transport.name, err)
		}
		state, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "Two\n\nBody\n", Head: f.feature, StagedRevision: changes.StagedRevision})
		if err != nil || state.Last == nil || state.Last.Outcome != contract.CommitSucceeded || state.Last.Hash != state.Head || state.Last.Subject != "Two" || !state.Last.Undoable || state.Message != "Two\n\nBody" {
			t.Fatalf("%s: Commit = %+v, %v", transport.name, state, err)
		}
		if got := git("show", "--name-only", "--format=", "HEAD"); got != "README.md" {
			t.Errorf("%s: committed %q; want README.md", transport.name, got)
		}
		f.same(t, "CommitState", func(c client.Client) outcome { return result(c.CommitState(ctx, f.root)) })
		undone, err := c.UndoCommit(ctx, contract.UndoCommitRequest{Project: f.root, Hash: state.Head})
		if err != nil || undone.Head != f.feature || undone.Last != nil {
			t.Fatalf("%s: UndoCommit = %+v, %v", transport.name, undone, err)
		}
		if _, err := c.UndoCommit(ctx, contract.UndoCommitRequest{Project: f.root, Hash: state.Head}); codeOf(err) != contract.CodeNotUndoable {
			t.Errorf("%s: a second UndoCommit = %v", transport.name, err)
		}
		changes, err = c.Stage(ctx, contract.StageRequest{Project: f.root, All: true})
		if err != nil || changes.Staged != 0 || changes.StagedRevision != "" {
			t.Fatalf("%s: unstaging all = %+v, %v", transport.name, changes, err)
		}
	}

	f.roots.SetReadOnly(f.root, true)
	refused := f.same(t, "Stage in a read-only root", func(c client.Client) outcome {
		return result(c.Stage(ctx, contract.StageRequest{Project: f.root, All: true, Stage: true}))
	})
	if kindOf(refused.Err) != contract.KindForbidden || codeOf(refused.Err) != contract.CodeReadOnly {
		t.Errorf("Stage in a read-only root = %+v", refused)
	}
	if state := f.same(t, "CommitState in a read-only root", func(c client.Client) outcome { return result(c.CommitState(ctx, f.root)) }); state.Err != nil {
		t.Errorf("CommitState in a read-only root = %+v", state)
	}
}

// Stage All takes new files, and an amend replaces HEAD with nothing staged.
func TestStageAllAndAmend(t *testing.T) {
	f, git := committing(t)
	ctx := context.Background()
	c := f.transports[0].client
	changes, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true, Stage: true})
	if err != nil || changes.Staged != 2 {
		t.Fatalf("Stage All = %+v, %v", changes, err)
	}
	state, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "All", Head: f.feature, StagedRevision: changes.StagedRevision})
	if err != nil || state.Last == nil || state.Last.Outcome != contract.CommitSucceeded {
		t.Fatalf("Commit = %+v, %v", state, err)
	}
	amended, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "Everything", Head: state.Head, Amend: true})
	if err != nil || amended.Last == nil || amended.Last.Subject != "Everything" || git("rev-parse", "HEAD~1") != f.feature {
		t.Fatalf("amend = %+v, %v", amended, err)
	}
	// Undoing an amend brings back the commit it replaced.
	undone, err := c.UndoCommit(ctx, contract.UndoCommitRequest{Project: f.root, Hash: amended.Head})
	if err != nil || undone.Head != state.Head {
		t.Errorf("undoing the amend = %+v, %v", undone, err)
	}
}

func TestPushedCommitsAreNotUndone(t *testing.T) {
	f, git := committing(t)
	ctx := context.Background()
	c := f.transports[0].client
	changes, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true, Stage: true})
	if err != nil {
		t.Fatal(err)
	}
	state, err := c.Commit(ctx, contract.CommitRequest{Project: f.root, Message: "Pushed", Head: f.feature, StagedRevision: changes.StagedRevision})
	if err != nil {
		t.Fatal(err)
	}
	git("update-ref", "refs/remotes/origin/feature", state.Head)
	if state, err = c.CommitState(ctx, f.root); err != nil || !state.Pushed || state.Last == nil || state.Last.Undoable {
		t.Errorf("state after a push = %+v, %v", state, err)
	}
	if _, err := c.UndoCommit(ctx, contract.UndoCommitRequest{Project: f.root, Hash: state.Head}); codeOf(err) != contract.CodeNotUndoable {
		t.Errorf("UndoCommit of a pushed commit = %v", err)
	}
}

// A failing hook keeps the staging and reports its output; a slow one
// answers as running, refuses other writes, and can be cancelled.
func TestHooksFailAndCancel(t *testing.T) {
	f, _ := committing(t)
	ctx := context.Background()
	c := f.transports[0].client
	hook := func(script string) {
		t.Helper()
		path := filepath.Join(f.root, ".git", "hooks", "pre-commit")
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("#!/bin/sh\n"+script), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	changes, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true, Stage: true})
	if err != nil {
		t.Fatal(err)
	}
	request := contract.CommitRequest{Project: f.root, Message: "Hooked", Head: f.feature, StagedRevision: changes.StagedRevision}
	hook("echo 'lint: 1 problem'; exit 1\n")
	state, err := c.Commit(ctx, request)
	if err != nil || state.Last == nil || state.Last.Outcome != contract.CommitFailed || state.Last.Output != "lint: 1 problem" || state.Head != f.feature {
		t.Fatalf("Commit with a failing hook = %+v, %v", state, err)
	}
	if after, err := c.Changes(ctx, f.root); err != nil || after.StagedRevision != changes.StagedRevision {
		t.Errorf("a failed commit changed what is staged: %+v, %v", after, err)
	}

	hook("sleep 60\n")
	started := time.Now()
	state, err = c.Commit(ctx, request)
	if err != nil || !state.Running || time.Since(started) > 20*time.Second {
		t.Fatalf("Commit with a slow hook = %+v, %v after %s", state, err, time.Since(started))
	}
	if _, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true}); codeOf(err) != contract.CodeGitBusy {
		t.Errorf("Stage during a commit = %v; want %s", err, contract.CodeGitBusy)
	}
	if state, err = c.CancelCommit(ctx, f.root); err != nil || state.Running || state.Last == nil || state.Last.Outcome != contract.CommitCancelled || state.Head != f.feature {
		t.Errorf("CancelCommit = %+v, %v", state, err)
	}
}

func TestCommitStateSaysWhatBlocks(t *testing.T) {
	f, git := committing(t)
	ctx := context.Background()
	c := f.transports[0].client
	git("config", "--unset", "user.name")
	git("config", "--unset", "user.email")
	git("config", "user.useConfigOnly", "true")
	if state, err := c.CommitState(ctx, f.root); err != nil || state.Blocked != contract.CommitNoIdentity {
		t.Errorf("without an author, state = %+v, %v", state, err)
	}
	if changes, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true, Stage: true}); err != nil || changes.Staged != 2 {
		t.Errorf("staging without an author = %+v, %v", changes, err)
	}
	if err := os.WriteFile(filepath.Join(f.root, ".git", "MERGE_HEAD"), []byte(f.main+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if state, err := c.CommitState(ctx, f.root); err != nil || state.Blocked != contract.CommitInProgress {
		t.Errorf("in a merge, state = %+v, %v", state, err)
	}
	if _, err := c.Stage(ctx, contract.StageRequest{Project: f.root, All: true}); codeOf(err) != contract.CodeCommitBlocked {
		t.Errorf("staging in a merge = %v; want %s", err, contract.CodeCommitBlocked)
	}

	folder := newFixture(t)
	if state, err := folder.transports[0].client.CommitState(ctx, folder.root); err != nil || state.Blocked != contract.CommitNotRepository {
		t.Errorf("in a folder, state = %+v, %v", state, err)
	}
}
