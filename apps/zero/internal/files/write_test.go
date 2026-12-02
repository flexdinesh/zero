//go:build darwin || linux

package files

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func readContent(t *testing.T, name string) string {
	t.Helper()
	content, err := os.ReadFile(name)
	if err != nil {
		t.Fatal(err)
	}
	return string(content)
}

func stat(t *testing.T, name string) fs.FileInfo {
	t.Helper()
	info, err := os.Lstat(name)
	if err != nil {
		t.Fatal(err)
	}
	return info
}

// A file only zero's user names is replaced: a new file takes its name and
// keeps its mode (decision 0196).
func TestWriteFileReplacesASoleFileKeepingItsMode(t *testing.T) {
	root := canonicalTempDir(t)
	name := filepath.Join(root, "script.sh")
	writeContent(t, name, "old\n")
	if err := os.Chmod(name, 0o751); err != nil {
		t.Fatal(err)
	}
	before := stat(t, name)
	if err := WriteFile(name, []byte("new\n")); err != nil {
		t.Fatal(err)
	}
	after := stat(t, name)
	if got := readContent(t, name); got != "new\n" {
		t.Errorf("content = %q; want new", got)
	}
	if os.SameFile(before, after) {
		t.Error("a sole file was written in place; want it replaced")
	}
	if after.Mode() != before.Mode() {
		t.Errorf("mode = %v; want %v", after.Mode(), before.Mode())
	}
	entries, err := os.ReadDir(root)
	if err != nil || len(entries) != 1 {
		t.Errorf("directory = %v, %v; want only script.sh, no temporary file", entries, err)
	}
}

// A hard link keeps its other names: both see the new content.
func TestWriteFileKeepsHardLinks(t *testing.T) {
	root := canonicalTempDir(t)
	name, other := filepath.Join(root, "a.txt"), filepath.Join(root, "b.txt")
	writeContent(t, name, "old\n")
	if err := os.Link(name, other); err != nil {
		t.Fatal(err)
	}
	if err := WriteFile(name, []byte("new\n")); err != nil {
		t.Fatal(err)
	}
	if !os.SameFile(stat(t, name), stat(t, other)) {
		t.Error("a.txt and b.txt are no longer one file")
	}
	if got := readContent(t, other); got != "new\n" {
		t.Errorf("b.txt = %q; want new", got)
	}
}

// Writes go to a symlink's resolved target, so the link stays a link.
func TestWriteFileThroughAResolvedSymlinkKeepsTheLink(t *testing.T) {
	root := canonicalTempDir(t)
	target, link := filepath.Join(root, "target.txt"), filepath.Join(root, "link.txt")
	writeContent(t, target, "old\n")
	if err := os.Symlink("target.txt", link); err != nil {
		t.Fatal(err)
	}
	resolved, err := ResolveFile(root, "link.txt")
	if err != nil {
		t.Fatal(err)
	}
	if err := WriteFile(resolved, []byte("new\n")); err != nil {
		t.Fatal(err)
	}
	if stat(t, link).Mode()&fs.ModeSymlink == 0 {
		t.Error("link.txt is no longer a symlink")
	}
	if got := readContent(t, link); got != "new\n" {
		t.Errorf("through the link = %q; want new", got)
	}
}

// A writable file in a directory zero cannot write saves in place.
func TestWriteFileInAReadOnlyDirectoryWritesInPlace(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root writes any directory")
	}
	root := canonicalTempDir(t)
	dir := filepath.Join(root, "locked")
	name := filepath.Join(dir, "a.txt")
	writeContent(t, name, "old\n")
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	before := stat(t, name)
	if err := WriteFile(name, []byte("new\n")); err != nil {
		t.Fatal(err)
	}
	if got := readContent(t, name); got != "new\n" || !os.SameFile(before, stat(t, name)) {
		t.Errorf("content = %q, same file %v; want new, in place", got, os.SameFile(before, stat(t, name)))
	}
}

func TestWritableReportsPermission(t *testing.T) {
	root := canonicalTempDir(t)
	name := filepath.Join(root, "a.txt")
	writeContent(t, name, "text\n")
	if err := Writable(name); err != nil {
		t.Errorf("Writable(0644 file) = %v; want nil", err)
	}
	if os.Geteuid() == 0 {
		t.Skip("root writes any file")
	}
	if err := os.Chmod(name, 0o444); err != nil {
		t.Fatal(err)
	}
	err := Writable(name)
	if !errors.Is(err, fs.ErrPermission) || ReadOnlyFileSystem(err) {
		t.Errorf("Writable(0444 file) = %v; want a permission error", err)
	}
}

func TestCreateFileRefusesAnExistingFile(t *testing.T) {
	root := canonicalTempDir(t)
	name := filepath.Join(root, "a.txt")
	if err := CreateFile(name, []byte("one\n")); err != nil {
		t.Fatal(err)
	}
	if err := CreateFile(name, []byte("two\n")); !errors.Is(err, fs.ErrExist) {
		t.Errorf("CreateFile(existing) = %v; want fs.ErrExist", err)
	}
	if got := readContent(t, name); got != "one\n" {
		t.Errorf("content = %q; want one", got)
	}
}

func TestResolveInScope(t *testing.T) {
	root := canonicalTempDir(t)
	outside := canonicalTempDir(t)
	for _, dir := range []string{"a/b", "node_modules", "real"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(root, "out")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("real", filepath.Join(root, "alias")); err != nil {
		t.Fatal(err)
	}
	if got, err := ResolveInScope(root, "a/b/new.md", 5); err != nil || got != filepath.Join(root, "a", "b", "new.md") {
		t.Errorf("ResolveInScope(a/b/new.md) = %q, %v", got, err)
	}
	for _, test := range []struct {
		rel   string
		depth int
		want  error
	}{
		{"../x.md", 5, ErrPathEscape},
		{"/etc/passwd", 5, ErrPathEscape},
		{"a/../../x.md", 5, ErrPathEscape},
		{"out/x.md", 5, ErrPathEscape},
		{"alias/x.md", 5, ErrNotIndexed},
		{"node_modules/x.js", 5, ErrNotIndexed},
		{".git/config", 5, ErrNotIndexed},
		{"a/b/new.md", 1, ErrNotIndexed},
	} {
		if _, err := ResolveInScope(root, test.rel, test.depth); !errors.Is(err, test.want) {
			t.Errorf("ResolveInScope(%q, %d) = %v; want %v", test.rel, test.depth, err, test.want)
		}
	}
	if _, err := ResolveInScope(root, "missing/x.md", 5); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("ResolveInScope(missing/x.md) = %v; want not exist", err)
	}
}
