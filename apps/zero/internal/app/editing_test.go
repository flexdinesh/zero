package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	gogit "github.com/go-git/go-git/v5"
	"github.com/go-git/go-git/v5/plumbing/object"

	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/pkg/contract"
)

// editFixture serves a root of documents in every editable state.
func editFixture(t *testing.T, config func(*Config)) (*App, string) {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string][]byte{
		"notes.md":         []byte("# Notes\n"),
		"crlf.txt":         []byte("one\r\ntwo\r\n"),
		"mixed.txt":        []byte("one\r\ntwo\n"),
		"latin1.txt":       {'c', 'a', 'f', 0xe9, '\n'},
		"blob.bin":         {'a', 0, 'b'},
		"image.png":        []byte("\x89PNG\r\n\x1a\nfake"),
		"large.txt":        bytes.Repeat([]byte("a"), EditLimit+1),
		"sub/deep/file.md": []byte("deep\n"),
	} {
		writeTestFile(t, filepath.Join(root, name), content)
	}
	roots, err := projects.NewRootSet([]string{root})
	if err != nil {
		t.Fatal(err)
	}
	cfg := Config{Roots: roots, Depth: 5, Types: document.Builtins(), WalkthroughDirectory: t.TempDir(), FeedbackDirectory: t.TempDir()}
	if config != nil {
		config(&cfg)
	}
	application, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return application, root
}

func writeTestFile(t *testing.T, name string, content []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(name, content, 0o644); err != nil {
		t.Fatal(err)
	}
}

func sha(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

func failureOf(t *testing.T, err error) *Error {
	t.Helper()
	var failure *Error
	if !errors.As(err, &failure) {
		t.Fatalf("error %v is not an *Error", err)
	}
	return failure
}

func TestPageReportsEditability(t *testing.T) {
	application, root := editFixture(t, nil)
	for _, test := range []struct {
		path     string
		blocked  contract.EditBlock
		revision string
	}{
		{"notes.md", contract.EditAllowed, sha("# Notes\n")},
		{"crlf.txt", contract.EditAllowed, sha("one\r\ntwo\r\n")},
		{"mixed.txt", contract.EditMixedLineEndings, sha("one\r\ntwo\n")},
		{"latin1.txt", contract.EditNotUTF8, sha("caf\xe9\n")},
		{"blob.bin", contract.EditBinary, ""},
		{"image.png", contract.EditBinary, ""},
		{"large.txt", contract.EditTooLarge, ""},
	} {
		page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: test.path})
		if err != nil {
			t.Fatalf("Page(%s): %v", test.path, err)
		}
		if page.EditBlocked != test.blocked || page.Editable != (test.blocked == contract.EditAllowed) || page.Revision != test.revision {
			t.Errorf("Page(%s) editable %v, blocked %q, revision %q; want blocked %q, revision %q", test.path, page.Editable, page.EditBlocked, page.Revision, test.blocked, test.revision)
		}
	}
	page, err := application.Documents.Page(contract.PageRequest{Project: root})
	if err != nil || page.Editable || page.EditBlocked != contract.EditAllowed || page.Revision != "" {
		t.Errorf("Page without a document = editable %v, blocked %q, revision %q, %v", page.Editable, page.EditBlocked, page.Revision, err)
	}
}

func TestPageOfACommitIsASnapshot(t *testing.T) {
	application, root := editFixture(t, nil)
	repo, err := gogit.PlainInit(root, false)
	if err != nil {
		t.Fatal(err)
	}
	worktree, err := repo.Worktree()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := worktree.Add("notes.md"); err != nil {
		t.Fatal(err)
	}
	hash, err := worktree.Commit("notes", &gogit.CommitOptions{Author: &object.Signature{Name: "zero", Email: "zero@example.com", When: time.Unix(1700000000, 0)}})
	if err != nil {
		t.Fatal(err)
	}
	page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "notes.md", At: hash.String()})
	if err != nil || page.Editable || page.EditBlocked != contract.EditSnapshot || page.Revision != "" {
		t.Errorf("Page at a commit = editable %v, blocked %q, revision %q, %v; want snapshot", page.Editable, page.EditBlocked, page.Revision, err)
	}
}

// The server's blocks come before the file's: a read-only root or an
// unauthenticated server blocks even text that could be edited, and Save
// refuses the same.
func TestServerBlocksEditing(t *testing.T) {
	for _, test := range []struct {
		name    string
		config  func(*Config)
		blocked contract.EditBlock
		message string
	}{
		{"read-only root", func(config *Config) {
			for _, root := range config.Roots.List() {
				config.Roots.SetReadOnly(root, true)
			}
		}, contract.EditReadOnlyRoot, "This folder was opened read-only."},
		{"unauthenticated", func(config *Config) { config.Unauthenticated = true }, contract.EditUnauthenticated, "This server shares files without authentication, so it saves nothing."},
	} {
		t.Run(test.name, func(t *testing.T) {
			application, root := editFixture(t, test.config)
			for _, path := range []string{"notes.md", "blob.bin"} {
				page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: path})
				if err != nil || page.Editable || page.EditBlocked != test.blocked {
					t.Errorf("Page(%s) = editable %v, blocked %q, %v; want %q", path, page.Editable, page.EditBlocked, err, test.blocked)
				}
			}
			_, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", BaseRevision: sha("# Notes\n"), Content: "changed\n"})
			if failure := failureOf(t, err); failure.Kind != contract.KindForbidden || failure.Code != contract.CodeReadOnly || failure.Message != test.message {
				t.Errorf("Save = %+v; want forbidden %s %q", failure, contract.CodeReadOnly, test.message)
			}
			if content, _ := os.ReadFile(filepath.Join(root, "notes.md")); string(content) != "# Notes\n" {
				t.Errorf("notes.md = %q; want unchanged", content)
			}
		})
	}
}

func TestFilePermissionsBlockEditing(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root writes any file")
	}
	application, root := editFixture(t, nil)
	name := filepath.Join(root, "notes.md")
	if err := os.Chmod(name, 0o444); err != nil {
		t.Fatal(err)
	}
	page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "notes.md"})
	if err != nil || page.Editable || page.EditBlocked != contract.EditNoPermission || page.Revision != sha("# Notes\n") {
		t.Errorf("Page(0444) = editable %v, blocked %q, revision %q, %v; want noPermission", page.Editable, page.EditBlocked, page.Revision, err)
	}
	_, err = application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", BaseRevision: sha("# Notes\n"), Content: "changed\n"})
	if failure := failureOf(t, err); failure.Kind != contract.KindForbidden || failure.Code != contract.CodeReadOnly {
		t.Errorf("Save(0444) = %+v; want forbidden %s", failure, contract.CodeReadOnly)
	}
}

func TestSaveWritesWhileTheBaseIsCurrent(t *testing.T) {
	application, root := editFixture(t, nil)
	saved, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "sub/deep/file.md", BaseRevision: sha("deep\n"), Content: "deeper\n"})
	if err != nil || saved.Revision != sha("deeper\n") || saved.Size != 7 {
		t.Fatalf("Save = %+v, %v", saved, err)
	}
	if content, _ := os.ReadFile(filepath.Join(root, "sub", "deep", "file.md")); string(content) != "deeper\n" {
		t.Errorf("file = %q; want deeper", content)
	}
	page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "sub/deep/file.md"})
	if err != nil || page.Revision != saved.Revision || page.Source != "deeper\n" {
		t.Errorf("Page after Save = revision %q, source %q, %v", page.Revision, page.Source, err)
	}

	// The saved revision is the next base; the old one conflicts.
	if _, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "sub/deep/file.md", BaseRevision: saved.Revision, Content: "again\n"}); err != nil {
		t.Errorf("Save on the saved revision: %v", err)
	}
	_, err = application.Documents.Save(contract.SaveDocument{Project: root, Path: "sub/deep/file.md", BaseRevision: saved.Revision, Content: "stale\n"})
	if failure := failureOf(t, err); failure.Kind != contract.KindConflict || failure.Code != contract.CodeFileChanged {
		t.Errorf("Save on a stale base = %+v; want conflict %s", failure, contract.CodeFileChanged)
	}
	// An empty base names no file, so an existing one has changed.
	_, err = application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", Content: "new\n"})
	if failure := failureOf(t, err); failure.Kind != contract.KindConflict || failure.Code != contract.CodeFileChanged {
		t.Errorf("Save with no base over a file = %+v; want conflict %s", failure, contract.CodeFileChanged)
	}
	if content, _ := os.ReadFile(filepath.Join(root, "sub", "deep", "file.md")); string(content) != "again\n" {
		t.Errorf("file = %q; want again", content)
	}
}

func TestSaveAfterTheFileWasDeleted(t *testing.T) {
	application, root := editFixture(t, nil)
	name := filepath.Join(root, "notes.md")
	// Index the file, then delete it on disk.
	if _, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "notes.md"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(name); err != nil {
		t.Fatal(err)
	}
	_, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", BaseRevision: sha("# Notes\n"), Content: "back\n"})
	if failure := failureOf(t, err); failure.Kind != contract.KindConflict || failure.Code != contract.CodeFileDeleted {
		t.Errorf("Save with a base over a deleted file = %+v; want conflict %s", failure, contract.CodeFileDeleted)
	}
	// An empty base recreates it.
	saved, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", Content: "back\n"})
	if err != nil || saved.Revision != sha("back\n") {
		t.Fatalf("Save recreating = %+v, %v", saved, err)
	}
	if content, _ := os.ReadFile(name); string(content) != "back\n" {
		t.Errorf("recreated = %q; want back", content)
	}
	// A missing folder is not recreated.
	if err := os.RemoveAll(filepath.Join(root, "sub")); err != nil {
		t.Fatal(err)
	}
	_, err = application.Documents.Save(contract.SaveDocument{Project: root, Path: "sub/deep/file.md", Content: "x\n"})
	if failure := failureOf(t, err); failure.Kind != contract.KindNotFound {
		t.Errorf("Save into a deleted folder = %+v; want not found", failure)
	}
	if _, err := os.Stat(filepath.Join(root, "sub")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("sub = %v; want still missing", err)
	}
}

func TestSaveStaysWithinTheProject(t *testing.T) {
	application, root := editFixture(t, nil)
	outside, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(outside, "secret.txt"), []byte("secret\n"))
	if err := os.Symlink(outside, filepath.Join(root, "out")); err != nil {
		t.Fatal(err)
	}
	writeTestFile(t, filepath.Join(root, "node_modules", "pkg.js"), []byte("x\n"))
	for _, test := range []struct {
		path string
		kind contract.ErrorKind
	}{
		{"../escape.txt", contract.KindInvalid},
		{filepath.Join(outside, "secret.txt"), contract.KindInvalid},
		{"out/secret.txt", contract.KindInvalid},
		{"out/new.txt", contract.KindInvalid},
		{"node_modules/pkg.js", contract.KindNotFound},
		{".git/config", contract.KindNotFound},
		{"", contract.KindInvalid},
	} {
		_, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: test.path, Content: "pwned\n"})
		if failure := failureOf(t, err); failure.Kind != test.kind {
			t.Errorf("Save(%q) = %+v; want %s", test.path, failure, test.kind)
		}
	}
	if content, _ := os.ReadFile(filepath.Join(outside, "secret.txt")); string(content) != "secret\n" {
		t.Errorf("outside file = %q; want unchanged", content)
	}
	if _, err := os.Stat(filepath.Join(outside, "new.txt")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("outside new.txt = %v; want not created", err)
	}
	if content, _ := os.ReadFile(filepath.Join(root, "node_modules", "pkg.js")); string(content) != "x\n" {
		t.Errorf("node_modules/pkg.js = %q; want unchanged", content)
	}
}

func TestSaveRefusesTextZeroWouldNotSave(t *testing.T) {
	application, root := editFixture(t, nil)
	base := sha("# Notes\n")
	for _, test := range []struct {
		name    string
		content string
		kind    contract.ErrorKind
	}{
		{"invalid UTF-8", "caf\xe9\n", contract.KindInvalid},
		{"too large", strings.Repeat("a", EditLimit+1), contract.KindTooLarge},
		{"binary", "a\x00b", contract.KindUnprocessable},
		{"mixed line endings", "one\r\ntwo\n", contract.KindUnprocessable},
	} {
		_, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", BaseRevision: base, Content: test.content})
		if failure := failureOf(t, err); failure.Kind != test.kind {
			t.Errorf("Save(%s) = %+v; want %s", test.name, failure, test.kind)
		}
	}
	if content, _ := os.ReadFile(filepath.Join(root, "notes.md")); string(content) != "# Notes\n" {
		t.Errorf("notes.md = %q; want unchanged", content)
	}
	// Exactly the limit saves.
	if _, err := application.Documents.Save(contract.SaveDocument{Project: root, Path: "notes.md", BaseRevision: base, Content: strings.Repeat("a", EditLimit)}); err != nil {
		t.Errorf("Save at the limit: %v", err)
	}
}

func TestBufferDiffComparesUnsavedTextWithTheDisk(t *testing.T) {
	application, root := editFixture(t, nil)
	diff, err := application.Documents.BufferDiff(contract.BufferDiffRequest{Project: root, Path: "notes.md", Content: "# Notes\nmore\n"})
	if err != nil {
		t.Fatal(err)
	}
	if diff.Status != contract.ChangeModified || diff.Path != "notes.md" || diff.DocumentType.ID != "markdown" ||
		diff.Original == nil || diff.Original.Content == nil || *diff.Original.Content != "# Notes\n" ||
		diff.Modified == nil || diff.Modified.Content == nil || *diff.Modified.Content != "# Notes\nmore\n" ||
		diff.LineDiff == nil || diff.LineDiff.Additions != 1 || diff.LineDiff.Deletions != 0 {
		t.Errorf("BufferDiff(modified) = %+v", diff)
	}

	if err := os.Remove(filepath.Join(root, "notes.md")); err != nil {
		t.Fatal(err)
	}
	diff, err = application.Documents.BufferDiff(contract.BufferDiffRequest{Project: root, Path: "notes.md", Content: "kept\n"})
	if err != nil {
		t.Fatal(err)
	}
	if diff.Status != contract.ChangeAdded || diff.Original != nil || diff.Modified == nil || diff.LineDiff == nil || diff.LineDiff.Additions != 1 {
		t.Errorf("BufferDiff(deleted) = %+v", diff)
	}

	if _, err := application.Documents.BufferDiff(contract.BufferDiffRequest{Project: root, Path: "../x.md", Content: "x"}); failureOf(t, err).Kind != contract.KindInvalid {
		t.Errorf("BufferDiff(escape) = %v; want invalid", err)
	}
	if _, err := application.Documents.BufferDiff(contract.BufferDiffRequest{Project: root, Path: "notes.md", Content: strings.Repeat("a", EditLimit+1)}); failureOf(t, err).Kind != contract.KindTooLarge {
		t.Errorf("BufferDiff(too large) = %v; want too large", err)
	}
}
