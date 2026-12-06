// Package files discovers in-scope files and safely resolves indexed paths.
package files

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
)

var (
	// ErrNotIndexed is returned when a path was not part of a scan's file index.
	ErrNotIndexed = errors.New("path is not indexed")
	// ErrPathEscape is returned when resolving a path would leave the scan root.
	ErrPathEscape = errors.New("path escapes scan root")
)

// Entry is a directory or supported file in a scan tree. Path is slash-separated
// and relative to the scan root; the root entry has an empty Path. Unread marks
// a directory whose entries the scan did not read (decision 0206).
type Entry struct {
	Name     string  `json:"name"`
	Path     string  `json:"path"`
	IsDir    bool    `json:"isDir"`
	Unread   bool    `json:"unread,omitempty"`
	Children []Entry `json:"children,omitempty"`
}

// Warning describes an entry that could not be inspected during a scan. Path
// is slash-separated and relative to the scan root.
type Warning struct {
	Path string
	Err  error
}

func (w Warning) Error() string {
	if w.Path == "" {
		return w.Err.Error()
	}
	return fmt.Sprintf("%s: %v", w.Path, w.Err)
}

// Unlimited is a ScanOptions.MaxDepth with no depth limit.
const Unlimited = -1

// ScanOptions bound what a scan reads (decision 0206). Set MaxDepth: the
// zero value reads only the root.
type ScanOptions struct {
	// Budget is how many entries (files and directories) the breadth-first
	// pass lists before it stops reading directories; zero or negative reads
	// every directory. A directory is read whole, so a scan may list a
	// little more than Budget.
	Budget int
	// MaxDepth is the depth of the deepest directory read, the root being
	// zero; negative is unlimited. Deeper directories are listed unread.
	MaxDepth int
	// Open lists root-relative directories to read although the pass left
	// them unread, reading their unread ancestors one level each. Each reads
	// breadth-first up to OpenBudget entries (zero or negative: unlimited).
	Open       []string
	OpenBudget int
}

// Index is the deterministic result of a scan. Files contains the paths of all
// supported files in tree traversal order. Warnings contains recoverable errors
// encountered below the root and is intentionally omitted from JSON output.
type Index struct {
	Tree     Entry     `json:"tree"`
	Files    []string  `json:"files"`
	Warnings []Warning `json:"-"`

	root    string
	fileSet map[string]struct{}
	ignored map[string]struct{}
	accepts func(string) bool
	// ignoredEntries holds every listed entry gitignore excludes, itself or
	// through an ignored ancestor; readDirs the root-relative directories
	// read, root first; entries the entries those directories hold, .git
	// aside.
	ignoredEntries map[string]struct{}
	readDirs       []string
	entries        int
}

// Scan builds an index rooted at root. The pass reads the root, then each
// directory breadth-first until options.Budget entries are listed; the
// directories left are listed unread. Gitignored directories are always
// listed unread unless options.Open names them. Excluded directory names
// are skipped at every level. .git entries of any type are never indexed.
// Directories that hold nothing stay in the tree.
//
// Symlinks are not included. Failure to open or inspect the root is fatal;
// failures below it are recorded in Index.Warnings and the rest of the scan is
// returned.
func Scan(root string, options ScanOptions, accepts func(string) bool) (*Index, error) {
	if accepts == nil {
		return nil, errors.New("file matcher is required")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return nil, fmt.Errorf("resolve scan root: %w", err)
	}

	canonicalRoot, err := filepath.EvalSymlinks(absRoot)
	if err != nil {
		return nil, fmt.Errorf("resolve scan root: %w", err)
	}

	rootInfo, err := os.Stat(canonicalRoot)
	if err != nil {
		return nil, fmt.Errorf("inspect scan root: %w", err)
	}
	if !rootInfo.IsDir() {
		return nil, fmt.Errorf("scan root %q is not a directory", root)
	}

	index := &Index{
		Files:          make([]string, 0),
		root:           canonicalRoot,
		fileSet:        make(map[string]struct{}),
		ignored:        make(map[string]struct{}),
		ignoredEntries: make(map[string]struct{}),
		accepts:        accepts,
	}
	index.Tree = Entry{Name: filepath.Base(canonicalRoot), IsDir: true, Unread: true}
	s := scanner{index: index, ignore: NewIgnoreRules(canonicalRoot)}

	if _, err := s.read(&index.Tree, false); err != nil {
		return nil, fmt.Errorf("read scan root: %w", err)
	}
	s.pass(options)
	for _, name := range openOrder(options.Open) {
		s.open(name, options.OpenBudget)
	}
	index.finish()
	return index, nil
}

// WithFolder returns a copy of the index with the directory name read as
// ScanOptions.Open reads it, up to budget entries; the receiver is not
// changed, so a shared index stays valid. A directory already read, or one
// that is gone, leaves the copy as the index was.
func (i *Index) WithFolder(name string, budget int) *Index {
	next := &Index{
		Tree:           cloneEntry(i.Tree),
		Files:          make([]string, 0, len(i.Files)),
		Warnings:       append([]Warning(nil), i.Warnings...),
		root:           i.root,
		fileSet:        make(map[string]struct{}, len(i.fileSet)),
		ignored:        make(map[string]struct{}, len(i.ignored)),
		accepts:        i.accepts,
		ignoredEntries: make(map[string]struct{}, len(i.ignoredEntries)),
		readDirs:       append([]string(nil), i.readDirs...),
		entries:        i.entries,
	}
	for entry := range i.ignoredEntries {
		next.ignoredEntries[entry] = struct{}{}
	}
	s := scanner{index: next, ignore: NewIgnoreRules(i.root)}
	s.open(path.Clean(filepath.ToSlash(name)), budget)
	next.finish()
	return next
}

// Folder returns the entry for the root-relative directory name ("" is the
// root), or false when the tree has no such directory.
func (i *Index) Folder(name string) (Entry, bool) {
	node := &i.Tree
	if name == "" || name == "." {
		return *node, true
	}
	for _, part := range strings.Split(name, "/") {
		node = childNamed(node, part)
		if node == nil || !node.IsDir {
			return Entry{}, false
		}
	}
	return *node, true
}

// Unread returns the unread directories gitignore does not exclude, in tree
// order: the folders a scan stopped short of (decision 0206).
func (i *Index) Unread() []string {
	var unread []string
	var walk func(entries []Entry)
	walk = func(entries []Entry) {
		for _, entry := range entries {
			if !entry.IsDir {
				continue
			}
			if entry.Unread {
				if _, ignored := i.ignoredEntries[entry.Path]; !ignored {
					unread = append(unread, entry.Path)
				}
				continue
			}
			walk(entry.Children)
		}
	}
	walk(i.Tree.Children)
	return unread
}

// Directories lists the absolute paths of the directories the scan read,
// root first, and counts the entries they hold other than .git. Watching
// them sees every change a rescan would.
func (i *Index) Directories() ([]string, int) {
	dirs := make([]string, len(i.readDirs))
	for n, dir := range i.readDirs {
		dirs[n] = filepath.Join(i.root, filepath.FromSlash(dir))
	}
	return dirs, i.entries
}

// Ignored reports whether an indexed file is excluded by gitignore rules: the
// root repository's core.excludesFile and info/exclude, including for linked
// worktrees, and the .gitignore files from the root down. Ignored files stay
// browsable; content search and code navigation skip them.
func (i *Index) Ignored(name string) bool {
	if i == nil {
		return false
	}
	_, ok := i.ignored[name]
	return ok
}

// RootPath returns the absolute, symlink-evaluated directory used by the scan.
func (i *Index) RootPath() string {
	return i.root
}

// Resolve returns an absolute path for an indexed supported file. It rejects
// unindexed paths and evaluates the current filesystem path to ensure it still
// resides within the scan root.
func (i *Index) Resolve(name string) (string, error) {
	if i == nil || i.root == "" {
		return "", ErrNotIndexed
	}
	if filepath.IsAbs(name) {
		return "", ErrPathEscape
	}

	rel := path.Clean(filepath.ToSlash(name))
	if rel == "." || rel == ".." || strings.HasPrefix(rel, "../") {
		return "", ErrPathEscape
	}
	if _, ok := i.fileSet[rel]; !ok {
		return "", ErrNotIndexed
	}

	candidate := filepath.Join(i.root, filepath.FromSlash(rel))
	resolved, err := filepath.EvalSymlinks(candidate)
	if err != nil {
		return "", fmt.Errorf("resolve indexed path %q: %w", rel, err)
	}
	if !Within(i.root, resolved) {
		return "", ErrPathEscape
	}

	info, err := os.Stat(resolved)
	if err != nil {
		return "", fmt.Errorf("inspect indexed path %q: %w", rel, err)
	}
	if !info.Mode().IsRegular() {
		return "", fmt.Errorf("resolve indexed path %q: not a regular file", rel)
	}
	return resolved, nil
}

// scanner reads directories into one index. Its ignore rules are not safe
// for concurrent use, so each scan has its own.
type scanner struct {
	index  *Index
	ignore *IgnoreRules
}

// pending is a directory waiting in a breadth-first read.
type pending struct {
	node    *Entry
	depth   int
	ignored bool
}

// pass reads the root's directories breadth-first within options' budget
// and depth, never descending into a gitignored one.
func (s *scanner) pass(options ScanOptions) {
	listed := len(s.index.Tree.Children)
	queue := s.queueChildren(nil, &s.index.Tree, 0, false, false)
	for len(queue) > 0 {
		next := queue[0]
		queue = queue[1:]
		if options.MaxDepth >= 0 && next.depth > options.MaxDepth {
			continue
		}
		if options.Budget > 0 && listed >= options.Budget {
			continue
		}
		if _, err := s.read(next.node, next.ignored); err != nil {
			continue
		}
		listed += len(next.node.Children)
		queue = s.queueChildren(queue, next.node, next.depth, next.ignored, false)
	}
}

// open reads the root-relative directory name and its unread ancestors, then
// its subtree breadth-first up to budget entries. Inside a directory that is
// not gitignored, gitignored ones stay unread; inside a gitignored one, the
// user asked for it, so everything below is read.
func (s *scanner) open(name string, budget int) {
	if name == "" || name == "." || name == ".." || strings.HasPrefix(name, "../") || strings.HasPrefix(name, "/") {
		return
	}
	node := &s.index.Tree
	ignored := false
	for _, part := range strings.Split(name, "/") {
		if node.Unread {
			if _, err := s.read(node, ignored); err != nil {
				return
			}
		}
		child := childNamed(node, part)
		if child == nil || !child.IsDir {
			return
		}
		node = child
		_, ignored = s.index.ignoredEntries[node.Path]
	}
	if !node.Unread {
		return
	}
	listed := 0
	queue := []pending{{node: node, ignored: ignored}}
	for len(queue) > 0 {
		next := queue[0]
		queue = queue[1:]
		if next.node != node && budget > 0 && listed >= budget {
			continue
		}
		if _, err := s.read(next.node, next.ignored); err != nil {
			continue
		}
		listed += len(next.node.Children)
		queue = s.queueChildren(queue, next.node, next.depth, next.ignored, ignored)
	}
}

// queueChildren appends node's unread child directories to queue, leaving
// gitignored ones out unless readIgnored.
func (s *scanner) queueChildren(queue []pending, node *Entry, depth int, ignored, readIgnored bool) []pending {
	for n := range node.Children {
		child := &node.Children[n]
		if !child.IsDir || !child.Unread {
			continue
		}
		_, childIgnored := s.index.ignoredEntries[child.Path]
		if childIgnored && !readIgnored {
			continue
		}
		queue = append(queue, pending{node: child, depth: depth + 1, ignored: ignored || childIgnored})
	}
	return queue
}

// read lists node's directory into its children, each child directory
// unread, and records which children gitignore excludes. inIgnored reports
// that node or an ancestor is ignored, which git never re-includes below.
// Failures below the root become warnings and leave node read and empty.
func (s *scanner) read(node *Entry, inIgnored bool) (int, error) {
	i := s.index
	node.Unread = false
	isRoot := node.Path == ""
	dirPath := i.root
	if !isRoot {
		dirPath = filepath.Join(i.root, filepath.FromSlash(node.Path))
	}
	fail := func(err error) (int, error) {
		if isRoot {
			return 0, err
		}
		i.Warnings = append(i.Warnings, Warning{Path: node.Path, Err: err})
		return 0, err
	}
	resolvedDir, err := filepath.EvalSymlinks(dirPath)
	if err != nil {
		return fail(err)
	}
	if !Within(i.root, resolvedDir) {
		return fail(ErrPathEscape)
	}
	entries, err := os.ReadDir(resolvedDir)
	if err != nil {
		return fail(err)
	}
	i.readDirs = append(i.readDirs, node.Path)

	children := make([]scannedEntry, 0, len(entries))
	for _, dirEntry := range entries {
		// Git metadata is never content, including a linked worktree's .git file.
		if dirEntry.Name() == ".git" {
			continue
		}
		i.entries++
		rel := joinSlash(node.Path, dirEntry.Name())
		info, infoErr := dirEntry.Info()
		if infoErr != nil {
			i.Warnings = append(i.Warnings, Warning{Path: rel, Err: infoErr})
			continue
		}
		if info.Mode()&fs.ModeSymlink != 0 {
			continue
		}
		if info.IsDir() {
			if Excluded(dirEntry.Name()) {
				continue
			}
			children = append(children, scannedEntry{name: dirEntry.Name(), path: rel, isDir: true})
			continue
		}
		if info.Mode().IsRegular() && i.accepts(dirEntry.Name()) {
			children = append(children, scannedEntry{name: dirEntry.Name(), path: rel})
		}
	}

	sort.Slice(children, func(a, b int) bool {
		if children[a].isDir != children[b].isDir {
			return children[a].isDir
		}
		aFold, bFold := strings.ToLower(children[a].name), strings.ToLower(children[b].name)
		if aFold != bFold {
			return aFold < bFold
		}
		return children[a].name < children[b].name
	})

	node.Children = make([]Entry, len(children))
	for n, child := range children {
		node.Children[n] = Entry{Name: child.name, Path: child.path, IsDir: child.isDir, Unread: child.isDir}
		if inIgnored || s.ignore.ignoredIn(node.Path, child.path, child.isDir) {
			i.ignoredEntries[child.path] = struct{}{}
		}
	}
	return len(children), nil
}

// finish lists the tree's files in traversal order with their ignore marks.
func (i *Index) finish() {
	i.Files = i.Files[:0]
	clear(i.fileSet)
	clear(i.ignored)
	var walk func(entries []Entry)
	walk = func(entries []Entry) {
		for _, entry := range entries {
			if entry.IsDir {
				walk(entry.Children)
				continue
			}
			i.Files = append(i.Files, entry.Path)
			i.fileSet[entry.Path] = struct{}{}
			if _, ok := i.ignoredEntries[entry.Path]; ok {
				i.ignored[entry.Path] = struct{}{}
			}
		}
	}
	walk(i.Tree.Children)
}

// openOrder returns names cleaned, deduplicated, and parents first.
func openOrder(names []string) []string {
	seen := map[string]struct{}{}
	ordered := make([]string, 0, len(names))
	for _, name := range names {
		clean := path.Clean(filepath.ToSlash(name))
		if _, ok := seen[clean]; ok {
			continue
		}
		seen[clean] = struct{}{}
		ordered = append(ordered, clean)
	}
	sort.SliceStable(ordered, func(a, b int) bool {
		return strings.Count(ordered[a], "/") < strings.Count(ordered[b], "/")
	})
	return ordered
}

func childNamed(node *Entry, name string) *Entry {
	for n := range node.Children {
		if node.Children[n].Name == name {
			return &node.Children[n]
		}
	}
	return nil
}

func cloneEntry(entry Entry) Entry {
	clone := entry
	if entry.Children != nil {
		clone.Children = make([]Entry, len(entry.Children))
		for n, child := range entry.Children {
			clone.Children[n] = cloneEntry(child)
		}
	}
	return clone
}

type scannedEntry struct {
	name  string
	path  string
	isDir bool
}

func joinSlash(parent, name string) string {
	if parent == "" {
		return name
	}
	return parent + "/" + name
}

// Within reports whether candidate is root or lies below it. Both paths must be
// absolute and symlink-evaluated.
func Within(root, candidate string) bool {
	rel, err := filepath.Rel(root, candidate)
	if err != nil || filepath.IsAbs(rel) {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}
