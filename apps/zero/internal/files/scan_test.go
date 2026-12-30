package files

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"
)

func TestScanSharedMarkdownFixtures(t *testing.T) {
	root := filepath.Join("..", "..", "..", "..", "testdata", "markdown")
	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}

	wantFiles := []string{
		"guides/code-blocks.md",
		"guides/diagrams.md",
		"guides/getting-started.md",
		"guides/images.md",
		"reference/topics/search.md",
		"reference/api.markdown",
		"README.md",
	}
	if !reflect.DeepEqual(index.Files, wantFiles) {
		t.Fatalf("Files = %v, want %v", index.Files, wantFiles)
	}
	// Folders without Markdown stay: the tree hides nothing on disk (0206).
	if got, want := childNames(index.Tree), []string{"assets", "code", "config", "guides", "navigation", "reference", "README.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("root children = %v, want %v", got, want)
	}
	if got, want := childNames(index.Tree.Children[5]), []string{"topics", "api.markdown"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("reference children = %v, want %v", got, want)
	}
	if got, want := childNames(index.Tree.Children[5].Children[0]), []string{"search.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("topics children = %v, want %v", got, want)
	}
	if len(index.Warnings) != 0 {
		t.Fatalf("Warnings = %v, want none", index.Warnings)
	}
}

func TestScanBuildsOrderedDepthLimitedTree(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "b.MARKDOWN"))
	writeFile(t, filepath.Join(root, "A.md"))
	writeFile(t, filepath.Join(root, "ignored.txt"))
	writeFile(t, filepath.Join(root, ".notes", "hidden.md"))
	writeFile(t, filepath.Join(root, "alpha", "one.md"))
	writeFile(t, filepath.Join(root, "alpha", "nested", "too-deep.md"))
	writeFile(t, filepath.Join(root, "Zoo", "z.md"))
	writeFile(t, filepath.Join(root, "node_modules", "excluded.md"))

	index, err := Scan(root, ScanOptions{MaxDepth: 1}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}

	if got, want := childNames(index.Tree), []string{".notes", "alpha", "Zoo", "A.md", "b.MARKDOWN"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("root children = %v, want %v", got, want)
	}
	if got, want := childNames(index.Tree.Children[1]), []string{"nested", "one.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("alpha children = %v, want %v", got, want)
	}
	if nested := index.Tree.Children[1].Children[0]; !nested.Unread || len(nested.Children) != 0 {
		t.Fatalf("nested = %+v, want listed unread past the depth", nested)
	}
	if got, want := index.Unread(), []string{"alpha/nested"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Unread() = %v, want %v", got, want)
	}
	if got, want := index.Files, []string{".notes/hidden.md", "alpha/one.md", "Zoo/z.md", "A.md", "b.MARKDOWN"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
	if len(index.Warnings) != 0 {
		t.Fatalf("Warnings = %v, want none", index.Warnings)
	}
}

func TestScanDepthZeroIncludesOnlyRootMarkdown(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "root.md"))
	writeFile(t, filepath.Join(root, "child", "child.md"))

	index, err := Scan(root, ScanOptions{}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	if got, want := childNames(index.Tree), []string{"child", "root.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("root children = %v, want %v", got, want)
	}
	if !index.Tree.Children[0].Unread {
		t.Fatal("child read at depth zero, want unread")
	}
	if got, want := index.Files, []string{"root.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
}

func TestScanKeepsDirectoriesWithoutIndexedFiles(t *testing.T) {
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "empty"), 0o755); err != nil {
		t.Fatal(err)
	}
	writeFile(t, filepath.Join(root, "only-text", "notes.txt"))
	writeFile(t, filepath.Join(root, "kept", "nested", "readme.md"))

	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	if got, want := childNames(index.Tree), []string{"empty", "kept", "only-text"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("root children = %v, want %v", got, want)
	}
	if empty := index.Tree.Children[0]; empty.Unread || len(empty.Children) != 0 {
		t.Fatalf("empty = %+v, want read and empty", empty)
	}
	if len(index.Unread()) != 0 {
		t.Fatalf("Unread() = %v, want none", index.Unread())
	}
	if got, want := index.Files, []string{"kept/nested/readme.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
}

func TestScanNegativeDepthIsUnlimitedAndSkipsExcludedNamesAnywhere(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "a", "b", "deep.markdown"))
	writeFile(t, filepath.Join(root, "a", "vendor", "skip.md"))

	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	if got, want := index.Files, []string{"a/b/deep.markdown"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
}

func TestScanSkipsFileAndDirectorySymlinks(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation commonly requires elevated privileges on Windows")
	}

	root := t.TempDir()
	outside := t.TempDir()
	writeFile(t, filepath.Join(root, "real.md"))
	writeFile(t, filepath.Join(outside, "outside.md"))
	if err := os.Symlink(outside, filepath.Join(root, "linked-dir")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "outside.md"), filepath.Join(root, "linked.md")); err != nil {
		t.Fatal(err)
	}

	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	if got, want := index.Files, []string{"real.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
}

func TestResolveAllowsIndexedFilesAndRejectsUnsafePaths(t *testing.T) {
	root := t.TempDir()
	writeFile(t, filepath.Join(root, "docs", "readme.md"))

	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	got, err := index.Resolve("docs/readme.md")
	if err != nil {
		t.Fatalf("Resolve() error = %v", err)
	}
	want, err := filepath.EvalSymlinks(filepath.Join(root, "docs", "readme.md"))
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("Resolve() = %q, want %q", got, want)
	}

	if _, err := index.Resolve("docs/missing.md"); !errors.Is(err, ErrNotIndexed) {
		t.Fatalf("Resolve(unindexed) error = %v, want ErrNotIndexed", err)
	}
	if _, err := index.Resolve("../outside.md"); !errors.Is(err, ErrPathEscape) {
		t.Fatalf("Resolve(traversal) error = %v, want ErrPathEscape", err)
	}
	if _, err := index.Resolve(filepath.Join(root, "docs", "readme.md")); !errors.Is(err, ErrPathEscape) {
		t.Fatalf("Resolve(absolute) error = %v, want ErrPathEscape", err)
	}
}

func TestResolveDetectsFileReplacedByEscapingSymlink(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation commonly requires elevated privileges on Windows")
	}

	root := t.TempDir()
	outside := t.TempDir()
	indexed := filepath.Join(root, "indexed.md")
	writeFile(t, indexed)
	writeFile(t, filepath.Join(outside, "outside.md"))

	index, err := Scan(root, ScanOptions{}, markdownFile)
	if err != nil {
		t.Fatalf("Scan() error = %v", err)
	}
	if err := os.Remove(indexed); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(outside, "outside.md"), indexed); err != nil {
		t.Fatal(err)
	}

	if _, err := index.Resolve("indexed.md"); !errors.Is(err, ErrPathEscape) {
		t.Fatalf("Resolve() error = %v, want ErrPathEscape", err)
	}
}

func TestScanRejectsInvalidRoots(t *testing.T) {
	if _, err := Scan(filepath.Join(t.TempDir(), "missing"), ScanOptions{MaxDepth: 1}, markdownFile); err == nil {
		t.Fatal("Scan(missing) error = nil, want error")
	}

	root := t.TempDir()
	file := filepath.Join(root, "file.md")
	writeFile(t, file)
	if _, err := Scan(file, ScanOptions{MaxDepth: 1}, markdownFile); err == nil {
		t.Fatal("Scan(file) error = nil, want error")
	}
}

func childNames(entry Entry) []string {
	names := make([]string, len(entry.Children))
	for n := range entry.Children {
		names[n] = entry.Children[n].Name
	}
	return names
}

func writeFile(t *testing.T, name string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, []byte("# Markdown\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}

func markdownFile(name string) bool {
	ext := strings.ToLower(filepath.Ext(name))
	return ext == ".md" || ext == ".markdown"
}

func TestScanUsesComposedFilePolicy(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"readme.md", "config.json", "nested/other.json", "other/skip.yaml"} {
		writeFile(t, filepath.Join(root, name))
	}
	index, err := Scan(root, ScanOptions{MaxDepth: 1}, func(name string) bool { return filepath.Ext(name) == ".json" })
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(index.Files, []string{"nested/other.json", "config.json"}) {
		t.Fatalf("composed policy = %v", index.Files)
	}
	if _, err := index.Resolve("readme.md"); !errors.Is(err, ErrNotIndexed) {
		t.Fatalf("disallowed resolve = %v", err)
	}
	if _, err := Scan(root, ScanOptions{MaxDepth: 1}, nil); err == nil {
		t.Fatal("implicit policy accepted")
	}
}

func TestScanStopsAtTheBudgetBreadthFirstAndListsTheRestUnread(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a/one.md", "a/deep/two.md", "b/three.md", "b/deeper/four.md", "root.md"} {
		writeFile(t, filepath.Join(root, filepath.FromSlash(name)))
	}

	// The root lists a, b, root.md (3); a lists deep, one.md (5), which
	// spends the budget before b is read.
	index, err := Scan(root, ScanOptions{Budget: 5, MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := index.Files, []string{"a/one.md", "root.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
	if got, want := index.Unread(), []string{"a/deep", "b"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Unread() = %v, want %v", got, want)
	}

	full, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := full.Files, []string{"a/deep/two.md", "a/one.md", "b/deeper/four.md", "b/three.md", "root.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("unbudgeted Files = %v, want %v", got, want)
	}
	if len(full.Unread()) != 0 {
		t.Fatalf("unbudgeted Unread() = %v", full.Unread())
	}
}

func TestScanListsGitignoredDirectoriesUnreadUntilOpened(t *testing.T) {
	isolateGitConfig(t)
	root := t.TempDir()
	writeContent(t, filepath.Join(root, ".gitignore"), "dist/\n")
	for _, name := range []string{"src/main.md", "dist/out.md", "dist/nested/deep.md", "dist/nested/more/x.md"} {
		writeFile(t, filepath.Join(root, filepath.FromSlash(name)))
	}

	index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := index.Files, []string{"src/main.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
	dist, ok := index.Folder("dist")
	if !ok || !dist.Unread {
		t.Fatalf("dist = %+v, %v; want listed unread", dist, ok)
	}
	// Only folders gitignore keeps are counted as unscanned.
	if len(index.Unread()) != 0 {
		t.Fatalf("Unread() = %v, want none: dist is gitignored", index.Unread())
	}
	dirs, _ := index.Directories()
	if want := []string{index.RootPath(), filepath.Join(index.RootPath(), "src")}; !reflect.DeepEqual(dirs, want) {
		t.Fatalf("Directories() = %v, want %v", dirs, want)
	}

	opened, err := Scan(root, ScanOptions{MaxDepth: Unlimited, Open: []string{"dist"}, OpenBudget: 3}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	// dist lists nested and out.md (2), nested lists more and deep.md (4),
	// then the budget leaves more unread. Inside an ignored folder every
	// folder reads, all of them ignored.
	if got, want := opened.Files, []string{"dist/nested/deep.md", "dist/out.md", "src/main.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("opened Files = %v, want %v", got, want)
	}
	if !opened.Ignored("dist/nested/deep.md") || opened.Ignored("src/main.md") {
		t.Fatal("opened ignore marks are wrong")
	}
	if more, ok := opened.Folder("dist/nested/more"); !ok || !more.Unread {
		t.Fatalf("dist/nested/more = %+v, %v; want unread past the open budget", more, ok)
	}
}

func TestScanOpensNestedFoldersThroughUnreadAncestors(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a/b/c/d.md", "a/b/sibling/e.md", "a/x.md"} {
		writeFile(t, filepath.Join(root, filepath.FromSlash(name)))
	}
	index, err := Scan(root, ScanOptions{MaxDepth: 0, Open: []string{"a/b/c", "missing/folder", "../escape"}}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := index.Files, []string{"a/b/c/d.md", "a/x.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Files = %v, want %v", got, want)
	}
	if got, want := index.Unread(), []string{"a/b/sibling"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("Unread() = %v, want %v", got, want)
	}
}

func TestWithFolderReadsAFolderIntoACopy(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a/b/one.md", "a/top.md"} {
		writeFile(t, filepath.Join(root, filepath.FromSlash(name)))
	}
	index, err := Scan(root, ScanOptions{MaxDepth: 0}, markdownFile)
	if err != nil {
		t.Fatal(err)
	}
	next := index.WithFolder("a", 2000)
	if got, want := next.Files, []string{"a/b/one.md", "a/top.md"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("copy Files = %v, want %v", got, want)
	}
	if _, err := next.Resolve("a/b/one.md"); err != nil {
		t.Fatalf("copy Resolve() = %v", err)
	}
	if folder, ok := next.Folder("a"); !ok || folder.Unread || len(folder.Children) != 2 {
		t.Fatalf("copy Folder(a) = %+v, %v", folder, ok)
	}
	if len(index.Files) != 0 || !index.Tree.Children[0].Unread {
		t.Fatal("WithFolder changed the shared index")
	}
	if again := next.WithFolder("a", 2000); !reflect.DeepEqual(again.Files, next.Files) {
		t.Fatalf("reading a read folder changed Files: %v", again.Files)
	}
}

func TestResolveInRootReadsFilesNoScanRead(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink creation commonly requires elevated privileges on Windows")
	}
	root := canonicalTempDir(t)
	writeFile(t, filepath.Join(root, "a", "b", "c", "d", "e", "f", "deep.md"))
	writeFile(t, filepath.Join(root, "node_modules", "pkg.md"))
	writeFile(t, filepath.Join(root, "real.md"))
	if err := os.Symlink(filepath.Join(root, "real.md"), filepath.Join(root, "link.md")); err != nil {
		t.Fatal(err)
	}
	got, err := ResolveInRoot(root, "a/b/c/d/e/f/deep.md")
	if err != nil || got != filepath.Join(root, "a", "b", "c", "d", "e", "f", "deep.md") {
		t.Fatalf("ResolveInRoot(deep) = %q, %v", got, err)
	}
	for _, test := range []struct {
		rel  string
		want error
	}{
		{"node_modules/pkg.md", ErrNotIndexed},
		{"link.md", ErrNotIndexed},
		{"a", ErrNotIndexed},
		{"../x.md", ErrPathEscape},
		{".git/config", ErrNotIndexed},
	} {
		if _, err := ResolveInRoot(root, test.rel); !errors.Is(err, test.want) {
			t.Errorf("ResolveInRoot(%q) = %v; want %v", test.rel, err, test.want)
		}
	}
}
