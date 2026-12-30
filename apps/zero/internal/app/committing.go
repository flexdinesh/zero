package app

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/flexdinesh/zero/internal/git"
	"github.com/flexdinesh/zero/internal/gitwrite"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Committing (decision 0209): zero stages, commits, and undoes its own last
// commit with the git binary, under the same policy as saving a file. Only
// paths of the change list are staged, and a commit names the HEAD and the
// staged content it was written for.

const (
	// stageTimeout bounds staging and undoing, within the server's 30 s.
	stageTimeout = 25 * time.Second
	// commitAnswer is how long Commit waits for hooks before it answers
	// with a running state.
	commitAnswer = 3 * time.Second
	// messageLimit bounds a commit message, in bytes.
	messageLimit = 256 << 10
	// slotWait is how long a write waits for another one in the checkout.
	slotWait = 5 * time.Second
)

// Committing messages.
const (
	gitFailure           = "Git couldn't do that: "
	GitBusyMessage       = "Another git operation is running here. Try again when it ends."
	StagedChangedMessage = "The staged changes or the branch moved since you looked. Check them, then commit again."
	NothingStagedMessage = "Nothing is staged."
	EmptyMessageMessage  = "Write a commit message."
	NotUndoableMessage   = "That commit can't be undone here: it is no longer the latest, or it was pushed."
)

// commitBlockMessages say why a checkout takes no commit.
var commitBlockMessages = map[contract.CommitBlock]string{
	contract.CommitNotRepository:   "This folder isn't a git repository.",
	contract.CommitUnauthenticated: "This server shares files without authentication, so it commits nothing.",
	contract.CommitReadOnlyRoot:    "This folder was opened read-only.",
	contract.CommitNoGit:           "Git isn't installed on the machine that serves this folder.",
	contract.CommitOldGit:          "Committing needs git " + gitwrite.MinimumVersion + " or later on the machine that serves this folder.",
	contract.CommitNoIdentity:      "Git doesn't know who you are. Set user.name and user.email, then commit.",
	contract.CommitConflicts:       "Resolve the conflicts first.",
	contract.CommitInProgress:      "A merge or rebase is in progress. Finish it in a terminal.",
}

// Committing writes a project's index and HEAD.
type Committing struct {
	*state
	source *SourceControl
	git    *gitwrite.Git

	mu        sync.Mutex
	checkouts map[string]*checkout
	attempts  int
}

// checkout is one worktree's writes. slot holds one token while a write
// runs; the rest is guarded by Committing.mu.
type checkout struct {
	slot    chan struct{}
	started time.Time
	cancel  context.CancelFunc
	last    *attempt
}

// attempt is the last finished commit. previous is HEAD before it, "" being
// before the first commit; head is HEAD once it ended.
type attempt struct {
	contract.CommitAttempt
	previous, head string
}

func (c *Committing) checkout(root string) *checkout {
	c.mu.Lock()
	defer c.mu.Unlock()
	found := c.checkouts[root]
	if found == nil {
		found = &checkout{slot: make(chan struct{}, 1)}
		c.checkouts[root] = found
	}
	return found
}

// acquire takes the checkout for a write, or reports it busy: at once while
// a commit runs, else after slotWait.
func (c *Committing) acquire(ctx context.Context, held *checkout) (func(), error) {
	c.mu.Lock()
	running := held.cancel != nil
	c.mu.Unlock()
	if running {
		return nil, gitBusy()
	}
	timer := time.NewTimer(slotWait)
	defer timer.Stop()
	select {
	case held.slot <- struct{}{}:
		return func() { <-held.slot }, nil
	case <-timer.C:
		return nil, gitBusy()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func gitBusy() *Error {
	return &Error{Kind: contract.KindConflict, Code: contract.CodeGitBusy, Message: GitBusyMessage}
}

func stagedChanged() *Error {
	return &Error{Kind: contract.KindConflict, Code: contract.CodeStagedChanged, Message: StagedChangedMessage}
}

// gitError is a failed write: busy, or what git printed.
func gitError(err error) error {
	if errors.Is(err, gitwrite.ErrBusy) {
		return gitBusy()
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return &Error{Kind: contract.KindInternal, Code: contract.CodeGitFailed, Message: gitFailure + "it took too long."}
	}
	return &Error{Kind: contract.KindUnprocessable, Code: contract.CodeGitFailed, Message: gitFailure + err.Error()}
}

// blocked is why the checkout takes no commit. Everything but a missing
// identity also keeps it from staging.
func (c *Committing) blocked(ctx context.Context, root string, repo *git.Repository) (contract.CommitBlock, error) {
	switch c.serverBlock(root) {
	case contract.EditUnauthenticated:
		return contract.CommitUnauthenticated, nil
	case contract.EditReadOnlyRoot:
		return contract.CommitReadOnlyRoot, nil
	}
	switch err := c.git.Check(ctx); {
	case errors.Is(err, gitwrite.ErrOldGit):
		return contract.CommitOldGit, nil
	case err != nil:
		return contract.CommitNoGit, nil
	}
	conflicted, err := repo.Conflicted()
	switch {
	case err != nil:
		return "", fail(contract.KindInternal, statusFailure+err.Error())
	case conflicted:
		return contract.CommitConflicts, nil
	case repo.InProgress():
		return contract.CommitInProgress, nil
	case !c.git.HasIdentity(ctx, root):
		return contract.CommitNoIdentity, nil
	}
	return contract.CommitAllowed, nil
}

func commitBlocked(block contract.CommitBlock) *Error {
	switch block {
	case contract.CommitUnauthenticated, contract.CommitReadOnlyRoot:
		return &Error{Kind: contract.KindForbidden, Code: contract.CodeReadOnly, Message: commitBlockMessages[block]}
	}
	return &Error{Kind: contract.KindConflict, Code: contract.CodeCommitBlocked, Message: commitBlockMessages[block]}
}

// open resolves a project and opens its repository for a write, refusing a
// blocked checkout unless allowed lists its block.
func (c *Committing) open(ctx context.Context, projectID string, allowed ...contract.CommitBlock) (string, *git.Repository, error) {
	project, err := c.source.project(projectID)
	if err != nil {
		return "", nil, err
	}
	repo, err := git.Open(project.Root)
	if errors.Is(err, git.ErrNotRepository) {
		return "", nil, commitBlocked(contract.CommitNotRepository)
	}
	if err != nil {
		return "", nil, fail(contract.KindInternal, statusFailure+err.Error())
	}
	block, err := c.blocked(ctx, project.Root, repo)
	if err == nil && block != contract.CommitAllowed {
		err = commitBlocked(block)
		for _, one := range allowed {
			if one == block {
				err = nil
			}
		}
	}
	if err != nil {
		_ = repo.Close()
		return "", nil, err
	}
	return project.Root, repo, nil
}

// State reports whether a project can commit, its HEAD, and its running or
// last commit.
func (c *Committing) State(ctx context.Context, projectID string) (contract.CommitState, error) {
	project, err := c.source.project(projectID)
	if err != nil {
		return contract.CommitState{}, err
	}
	repo, err := git.Open(project.Root)
	if errors.Is(err, git.ErrNotRepository) {
		return contract.CommitState{Blocked: contract.CommitNotRepository}, nil
	}
	if err != nil {
		return contract.CommitState{}, fail(contract.KindInternal, statusFailure+err.Error())
	}
	defer func() { _ = repo.Close() }()
	ctx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()
	block, err := c.blocked(ctx, project.Root, repo)
	if err != nil {
		return contract.CommitState{}, err
	}
	if block == contract.CommitAllowed {
		// Hooks and signing need the login environment by the first write.
		c.git.Warm()
	}
	state := contract.CommitState{Blocked: block, Branch: repo.Branch()}
	head, message, err := repo.HeadMessage()
	if err != nil {
		return contract.CommitState{}, fail(contract.KindInternal, historyFailure+err.Error())
	}
	state.Head, state.Message = hashString(head), strings.TrimRight(message, "\n")
	if !head.IsZero() {
		if state.Pushed, err = repo.Pushed(ctx, head); err != nil {
			return contract.CommitState{}, fail(contract.KindInternal, historyFailure+err.Error())
		}
	}

	held := c.checkout(project.Root)
	c.mu.Lock()
	defer c.mu.Unlock()
	if held.cancel != nil {
		state.Running, state.Seconds = true, int(time.Since(held.started).Seconds())
		return state, nil
	}
	if last := held.last; last != nil && last.head == state.Head {
		shown := last.CommitAttempt
		shown.Undoable = shown.Outcome == contract.CommitSucceeded && !state.Pushed
		state.Last = &shown
	}
	return state, nil
}

// Stage stages or unstages paths of the change list, or all of it, and
// answers the new list. Paths no longer changed are left alone.
func (c *Committing) Stage(ctx context.Context, request contract.StageRequest) (contract.ChangesResponse, error) {
	if !request.All && len(request.Paths) == 0 {
		return contract.ChangesResponse{}, fail(contract.KindInvalid, NoFileMessage)
	}
	root, repo, err := c.open(ctx, request.Project, contract.CommitNoIdentity)
	if err != nil {
		return contract.ChangesResponse{}, err
	}
	defer func() { _ = repo.Close() }()
	release, err := c.acquire(ctx, c.checkout(root))
	if err != nil {
		return contract.ChangesResponse{}, err
	}
	defer release()
	write, cancel := context.WithTimeout(ctx, stageTimeout)
	defer cancel()
	changes, err := repo.Status(write, git.StatusOptions{})
	if err != nil {
		return contract.ChangesResponse{}, fail(contract.KindInternal, statusFailure+err.Error())
	}
	if paths := stagePaths(changes, request); len(paths) > 0 {
		if request.Stage {
			err = c.git.Stage(write, root, paths)
		} else {
			err = c.git.Unstage(write, root, paths)
		}
		if err != nil {
			return contract.ChangesResponse{}, gitError(err)
		}
	}
	return c.source.Changes(ctx, request.Project)
}

// stagePaths are the repository paths a request names that its stage would
// change: a rename is both its paths.
func stagePaths(changes git.Changes, request contract.StageRequest) []string {
	wanted := map[string]bool{}
	for _, path := range request.Paths {
		wanted[path] = true
	}
	done := git.StageNone
	if request.Stage {
		done = git.StageAll
	}
	var paths []string
	for _, change := range changes.Files {
		if !request.All && !wanted[change.Path] || changes.Staging.Stages[change.Path] == done {
			continue
		}
		paths = append(paths, change.Path)
		if change.OldPath != "" {
			paths = append(paths, change.OldPath)
		}
	}
	// Staging a file that matches HEAD again drops what is staged of it, so
	// Stage All leaves these alone.
	for _, change := range changes.Staging.Only {
		if wanted[change.Path] || request.All && !request.Stage {
			paths = append(paths, change.Path)
		}
	}
	return paths
}

// Commit commits what is staged and waits a little for it: the answer is the
// state after it, or a running one. The commit outlives the request.
func (c *Committing) Commit(ctx context.Context, request contract.CommitRequest) (contract.CommitState, error) {
	message := strings.TrimSpace(request.Message)
	switch {
	case message == "":
		return contract.CommitState{}, fail(contract.KindInvalid, EmptyMessageMessage)
	case len(message) > messageLimit:
		return contract.CommitState{}, fail(contract.KindTooLarge, fmt.Sprintf("A commit message is at most %d KiB.", messageLimit>>10))
	case !utf8.ValidString(message), strings.ContainsRune(message, 0):
		return contract.CommitState{}, fail(contract.KindInvalid, "The commit message is not plain text.")
	}
	root, repo, err := c.open(ctx, request.Project)
	if err != nil {
		return contract.CommitState{}, err
	}
	defer func() { _ = repo.Close() }()
	held := c.checkout(root)
	release, err := c.acquire(ctx, held)
	if err != nil {
		return contract.CommitState{}, err
	}
	previous, err := checkBase(ctx, repo, request)
	if err != nil {
		release()
		return contract.CommitState{}, err
	}

	run, cancel := context.WithCancel(context.Background())
	c.mu.Lock()
	held.started, held.cancel, held.last = time.Now(), cancel, nil
	c.mu.Unlock()
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer cancel()
		output, truncated, err := c.git.Commit(run, root, gitwrite.Commit{Message: message + "\n", Amend: request.Amend, SignOff: request.SignOff})
		finished := finish(root, previous, output, truncated, err)
		c.mu.Lock()
		c.attempts++
		finished.ID = c.attempts
		held.cancel, held.last = nil, &finished
		c.mu.Unlock()
		release()
	}()
	timer := time.NewTimer(commitAnswer)
	defer timer.Stop()
	select {
	case <-done:
	case <-timer.C:
	case <-ctx.Done():
		return contract.CommitState{}, ctx.Err()
	}
	return c.State(ctx, request.Project)
}

// checkBase refuses a commit written for another HEAD or other staged
// content, or with nothing to commit, and returns HEAD.
func checkBase(ctx context.Context, repo *git.Repository, request contract.CommitRequest) (string, error) {
	head, _, err := repo.HeadMessage()
	if err != nil {
		return "", fail(contract.KindInternal, historyFailure+err.Error())
	}
	ctx, cancel := context.WithTimeout(ctx, statusTimeout)
	defer cancel()
	revision, err := repo.StagedRevision(ctx)
	if err != nil {
		return "", fail(contract.KindInternal, statusFailure+err.Error())
	}
	previous := hashString(head)
	switch {
	case previous != request.Head, revision != request.StagedRevision:
		return "", stagedChanged()
	case request.Amend && previous == "":
		return "", fail(contract.KindInvalid, "There is no commit to amend.")
	case revision == "" && !request.Amend:
		return "", &Error{Kind: contract.KindConflict, Code: contract.CodeNothingStaged, Message: NothingStagedMessage}
	}
	return previous, nil
}

// finish reads how a commit ended. One cancelled after git moved HEAD, in
// its post-commit hook, was made.
func finish(root, previous, output string, truncated bool, err error) attempt {
	result := attempt{previous: previous, head: previous}
	result.Output, result.OutputTruncated = output, truncated
	head, headErr := git.ReadHead(root)
	if headErr == nil {
		result.head = head.Commit
	}
	cancelled := errors.Is(err, context.Canceled)
	switch {
	case err == nil && headErr == nil, cancelled && headErr == nil && head.Commit != previous:
		result.Outcome, result.Hash, result.Subject = contract.CommitSucceeded, head.Commit, head.Subject
	case cancelled:
		result.Outcome = contract.CommitCancelled
	default:
		result.Outcome = contract.CommitFailed
		if result.Output == "" {
			result.Output = errors.Join(err, headErr).Error()
		}
	}
	return result
}

// Cancel stops a project's running commit, if any, and answers the state.
func (c *Committing) Cancel(ctx context.Context, projectID string) (contract.CommitState, error) {
	project, err := c.source.project(projectID)
	if err != nil {
		return contract.CommitState{}, err
	}
	if block := c.serverBlock(project.Root); block != contract.EditAllowed {
		return contract.CommitState{}, readOnly(block)
	}
	held := c.checkout(project.Root)
	c.mu.Lock()
	if held.cancel != nil {
		held.cancel()
	}
	c.mu.Unlock()
	// The commit's slot frees once git and its hooks ended.
	select {
	case held.slot <- struct{}{}:
		<-held.slot
	case <-time.After(commitAnswer):
	case <-ctx.Done():
		return contract.CommitState{}, ctx.Err()
	}
	return c.State(ctx, projectID)
}

// Undo moves the branch back from zero's last commit, which must still be
// HEAD and on no remote-tracking branch; its changes stay staged.
func (c *Committing) Undo(ctx context.Context, request contract.UndoCommitRequest) (contract.CommitState, error) {
	root, repo, err := c.open(ctx, request.Project, contract.CommitNoIdentity)
	if err != nil {
		return contract.CommitState{}, err
	}
	defer func() { _ = repo.Close() }()
	held := c.checkout(root)
	release, err := c.acquire(ctx, held)
	if err != nil {
		return contract.CommitState{}, err
	}
	defer release()
	notUndoable := &Error{Kind: contract.KindConflict, Code: contract.CodeNotUndoable, Message: NotUndoableMessage}
	c.mu.Lock()
	last := held.last
	c.mu.Unlock()
	if last == nil || last.Outcome != contract.CommitSucceeded || last.Hash != request.Hash {
		return contract.CommitState{}, notUndoable
	}
	head, _, err := repo.HeadMessage()
	if err != nil {
		return contract.CommitState{}, fail(contract.KindInternal, historyFailure+err.Error())
	}
	if head.String() != request.Hash {
		return contract.CommitState{}, notUndoable
	}
	write, cancel := context.WithTimeout(ctx, stageTimeout)
	defer cancel()
	pushed, err := repo.Pushed(write, head)
	if err != nil {
		return contract.CommitState{}, fail(contract.KindInternal, historyFailure+err.Error())
	}
	if pushed {
		return contract.CommitState{}, notUndoable
	}
	if err := c.git.Undo(write, root, request.Hash, last.previous); err != nil {
		return contract.CommitState{}, gitError(err)
	}
	c.mu.Lock()
	held.last = nil
	c.mu.Unlock()
	return c.State(ctx, request.Project)
}
