package app

import (
	"sync"

	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/projects"
)

const (
	// DefaultTreeBudget is the entries a project's scan reads before it
	// lists the folders left unread (decision 0206).
	DefaultTreeBudget = 50_000
	// OpenFolderBudget is the entries reading one opened folder takes.
	OpenFolderBudget = 2_000
	// maxOpenFolders bounds the folders a project keeps reading; the
	// oldest opened goes first.
	maxOpenFolders = 256
)

// treeScopes are what each project's scan reads beyond its budget: the
// folders opened in a client and whether a client lifted the budget. They
// last while the server runs (decision 0206).
type treeScopes struct {
	mu     sync.Mutex
	scopes map[string]*treeScope
}

type treeScope struct {
	open []string
	all  bool
	// version moves with every change, so a kept index read under another
	// scope is not reused.
	version uint64
}

func newTreeScopes() *treeScopes {
	return &treeScopes{scopes: map[string]*treeScope{}}
}

// options returns the scan options of root and their version: Budget and
// Depth from the configuration, a broad folder's top level only (decision
// 0194), and the root's opened folders; All lifts the budget, and a broad
// folder's top-level limit with it.
func (t *treeScopes) options(root string, config Config) (files.ScanOptions, uint64) {
	options := files.ScanOptions{Budget: config.TreeBudget, MaxDepth: config.Depth, OpenBudget: OpenFolderBudget}
	broad := projects.Broad(root)
	if broad {
		options.MaxDepth = 0
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	scope, ok := t.scopes[root]
	if !ok {
		return options, 0
	}
	options.Open = append([]string(nil), scope.open...)
	if scope.all {
		options.Budget = 0
		if broad {
			options.MaxDepth = config.Depth
		}
	}
	return options, scope.version
}

// version is root's scope version.
func (t *treeScopes) version(root string) uint64 {
	t.mu.Lock()
	defer t.mu.Unlock()
	if scope, ok := t.scopes[root]; ok {
		return scope.version
	}
	return 0
}

// all reports whether root's budget is lifted.
func (t *treeScopes) all(root string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	scope, ok := t.scopes[root]
	return ok && scope.all
}

// liftBudget lifts root's budget, reporting whether it changed.
func (t *treeScopes) liftBudget(root string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	scope := t.scope(root)
	if scope.all {
		return false
	}
	scope.all = true
	scope.version++
	return true
}

// open keeps reading the root-relative folder in root's scans, reporting
// the version before and after; they are equal when it was already kept.
func (t *treeScopes) open(root, folder string) (before, after uint64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	scope := t.scope(root)
	before = scope.version
	for _, kept := range scope.open {
		if kept == folder {
			return before, before
		}
	}
	scope.open = append(scope.open, folder)
	if len(scope.open) > maxOpenFolders {
		scope.open = append([]string(nil), scope.open[len(scope.open)-maxOpenFolders:]...)
	}
	scope.version++
	return before, scope.version
}

func (t *treeScopes) scope(root string) *treeScope {
	scope, ok := t.scopes[root]
	if !ok {
		scope = &treeScope{}
		t.scopes[root] = scope
	}
	return scope
}
