package git

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/go-git/go-git/v5/plumbing"
	"github.com/go-git/go-git/v5/plumbing/filemode"
)

// Stage is how much of a change the index holds (decision 0209).
type Stage string

const (
	// StageNone: the index still holds HEAD's file.
	StageNone Stage = "none"
	// StagePartial: the index differs from both HEAD and the working tree.
	StagePartial Stage = "partial"
	// StageAll: the index holds the working tree's file.
	StageAll Stage = "all"
)

// Staging is what the index holds of a worktree's changes.
type Staging struct {
	// Stages holds each change's stage, by Change.Path.
	Stages map[string]Stage
	// Only are staged changes the worktree does not show, by path: its file
	// matches HEAD again, or is a submodule.
	Only []Change
	// Count is the changes with anything staged, Only's included.
	Count int
	// Revision names the staged changes' paths and content, "" for none.
	Revision string
}

// stagedChange is one path whose index entry differs from HEAD.
type stagedChange struct {
	status Status
	mode   filemode.FileMode
	hash   plumbing.Hash
}

// stagedChanges are the paths whose index entries differ from HEAD's files
// and submodules. Intent-to-add entries stage nothing.
func stagedChanges(head map[string]recorded, staged stagedFiles) map[string]stagedChange {
	changes := map[string]stagedChange{}
	compare := func(name string, mode filemode.FileMode, hash plumbing.Hash) {
		committed, ok := head[name]
		switch {
		case !ok:
			changes[name] = stagedChange{status: Added, mode: mode, hash: hash}
		case committed.hash != hash || normalMode(committed.mode) != normalMode(mode):
			changes[name] = stagedChange{status: Modified, mode: mode, hash: hash}
		}
	}
	held := func(name string) bool {
		entry, ok := staged.entries[name]
		return ok && !entry.entry.IntentToAdd || !staged.submodules[name].IsZero()
	}
	for name, entry := range staged.entries {
		if !entry.entry.IntentToAdd {
			compare(name, entry.entry.Mode, entry.entry.Hash)
		}
	}
	for name, hash := range staged.submodules {
		compare(name, filemode.Submodule, hash)
	}
	for name := range head {
		if !held(name) {
			changes[name] = stagedChange{status: Deleted}
		}
	}
	return changes
}

// revisionOf hashes staged changes; none is "".
func revisionOf(changes map[string]stagedChange) string {
	if len(changes) == 0 {
		return ""
	}
	names := make([]string, 0, len(changes))
	for name := range changes {
		names = append(names, name)
	}
	sort.Strings(names)
	sum := sha256.New()
	for _, name := range names {
		change := changes[name]
		_, _ = fmt.Fprintf(sum, "%s\x00%s %s\n", name, change.mode, change.hash)
	}
	return hex.EncodeToString(sum.Sum(nil))
}

// staging relates changes, the worktree's since HEAD, to the index.
func (w *worktree) staging(changes []Change, staged map[string]stagedChange) (Staging, error) {
	result := Staging{Stages: make(map[string]Stage, len(changes)), Only: []Change{}, Revision: revisionOf(staged)}
	shown := map[string]bool{}
	for _, change := range changes {
		stage, err := w.stage(change.Path, staged)
		if err != nil {
			return Staging{}, err
		}
		shown[change.Path] = true
		if change.OldPath != "" {
			shown[change.OldPath] = true
			old, err := w.stage(change.OldPath, staged)
			if err != nil {
				return Staging{}, err
			}
			if old != stage {
				stage = StagePartial
			}
		}
		result.Stages[change.Path] = stage
		if stage != StageNone {
			result.Count++
		}
	}
	for name, change := range staged {
		if !shown[name] {
			result.Only = append(result.Only, Change{Path: name, Status: change.status})
		}
	}
	sort.Slice(result.Only, func(a, b int) bool { return result.Only[a].Path < result.Only[b].Path })
	result.Count += len(result.Only)
	return result, nil
}

// stage compares one path's index entry with HEAD, then with the worktree.
func (w *worktree) stage(name string, staged map[string]stagedChange) (Stage, error) {
	change, ok := staged[name]
	if !ok {
		return StageNone, nil
	}
	file, err := w.file(name)
	if err != nil {
		return "", err
	}
	if !file.exists || change.status == Deleted {
		if !file.exists && change.status == Deleted {
			return StageAll, nil
		}
		return StagePartial, nil
	}
	if file.mode != normalMode(change.mode) {
		return StagePartial, nil
	}
	hash, err := w.hash(name, file)
	if err != nil {
		return "", err
	}
	if hash != change.hash {
		return StagePartial, nil
	}
	return StageAll, nil
}

// StagedRevision reads Staging.Revision alone, without the working tree.
func (r *Repository) StagedRevision(ctx context.Context) (string, error) {
	tree, err := r.headTree()
	if err != nil {
		return "", err
	}
	head, err := r.treeEntries(ctx, tree, true)
	if err != nil {
		return "", err
	}
	staged, err := r.readIndex()
	if err != nil {
		return "", err
	}
	return revisionOf(stagedChanges(head, staged)), nil
}

// HeadMessage is HEAD's commit and its whole message; before the first
// commit the hash is zero.
func (r *Repository) HeadMessage() (Hash, string, error) {
	commit, err := r.headCommit()
	if err != nil || commit == nil {
		return Hash{}, "", err
	}
	return Hash(commit.Hash), commit.Message, nil
}

// Conflicted reports unresolved conflicts in the index.
func (r *Repository) Conflicted() (bool, error) {
	staged, err := r.readIndex()
	return staged.conflicted, err
}

// operationFiles exist in a worktree's git directory while the operation
// each belongs to waits to continue.
var operationFiles = []string{"MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"}

// InProgress reports a merge, rebase, cherry-pick, or revert under way.
func (r *Repository) InProgress() bool {
	for _, name := range operationFiles {
		if _, err := os.Lstat(filepath.Join(r.gitDir, name)); err == nil {
			return true
		}
	}
	return false
}

// pushedSteps bounds the remote-tracking commits Pushed walks.
const pushedSteps = 10_000

// Pushed reports that a remote-tracking branch has the commit hash. It walks
// their commits back to hash's committer date; past pushedSteps it
// reports true, the answer that keeps the commit.
func (r *Repository) Pushed(ctx context.Context, hash Hash) (bool, error) {
	target := plumbing.Hash(hash)
	commit, err := r.commit(target)
	if err != nil {
		return false, err
	}
	refs, err := r.storage.IterReferences()
	if err != nil {
		return false, fmt.Errorf("read references: %w", err)
	}
	defer refs.Close()
	w, err := r.newWalker(ctx)
	if err != nil {
		return false, err
	}
	var queue commitQueue
	seen := map[plumbing.Hash]bool{}
	add := func(hash plumbing.Hash) error {
		if seen[hash] {
			return nil
		}
		seen[hash] = true
		tip, err := r.commit(hash)
		if errors.Is(err, ErrUnavailable) {
			return nil
		}
		if err != nil {
			return err
		}
		if !tip.Committer.When.Before(commit.Committer.When) {
			queue.add(tip)
		}
		return nil
	}
	err = refs.ForEach(func(ref *plumbing.Reference) error {
		if ref.Type() != plumbing.HashReference || !strings.HasPrefix(ref.Name().String(), remotePrefix) {
			return nil
		}
		return add(ref.Hash())
	})
	if err != nil {
		return false, err
	}
	for queue.Len() > 0 && !seen[target] {
		if w.steps >= pushedSteps {
			return true, nil
		}
		if err := w.step(); err != nil {
			return false, err
		}
		for _, parent := range w.parents(queue.pop()) {
			if err := add(parent); err != nil {
				return false, err
			}
		}
	}
	return seen[target], nil
}
