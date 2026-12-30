package files

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// gitSpellings are names that reach .git on some file system: macOS disks
// ignore case, and HFS+ ignores zero-width characters.
var gitSpellings = []string{".git", ".GIT", ".Git", ".gi\u200ct", "\ufeff.git", ".git\u200d", ".\u202aG\u206fIT"}

func TestIsGitKnowsEverySpelling(t *testing.T) {
	for _, name := range gitSpellings {
		if !IsGit(name) || !Excluded(name) {
			t.Errorf("IsGit(%q) = %v, Excluded = %v; want both", name, IsGit(name), Excluded(name))
		}
	}
	for _, name := range []string{"", ".", "git", ".gitignore", ".github", ".gi", ".git2", ".gít", ".git ", "x.git", "\u200c"} {
		if IsGit(name) {
			t.Errorf("IsGit(%q) = true", name)
		}
	}
	for name, want := range map[string]bool{"vendor": true, "Vendor": false, "node_modules": true, "Node_Modules": false} {
		if Excluded(name) != want {
			t.Errorf("Excluded(%q) = %v, want %v", name, !want, want)
		}
	}
}

func TestGitIsHiddenAndRefusedUnderEverySpelling(t *testing.T) {
	for _, name := range gitSpellings {
		t.Run(name, func(t *testing.T) {
			root := canonicalTemp(t)
			writeFile(t, filepath.Join(root, name, "config"))
			writeFile(t, filepath.Join(root, "Vendor", "kept.md"))
			index, err := Scan(root, ScanOptions{MaxDepth: Unlimited}, func(string) bool { return true })
			if err != nil {
				t.Fatal(err)
			}
			if len(index.Files) != 1 || index.Files[0] != "Vendor/kept.md" {
				t.Errorf("scan lists %q", index.Files)
			}
			if !NewIgnoreRules(root).Ignored(name+"/config", false) {
				t.Error("not ignored")
			}
			for _, path := range []string{name, name + "/config", name + "/new"} {
				if _, err := ResolveInScope(root, path); !errors.Is(err, ErrNotIndexed) {
					t.Errorf("ResolveInScope(%q) = %v", path, err)
				}
				if _, err := ResolveInRoot(root, path); !errors.Is(err, ErrNotIndexed) {
					t.Errorf("ResolveInRoot(%q) = %v", path, err)
				}
				if _, err := ResolveFile(root, path); !errors.Is(err, ErrNotIndexed) {
					t.Errorf("ResolveFile(%q) = %v", path, err)
				}
			}
		})
	}
}

func TestResolveFileRefusesASymlinkIntoGit(t *testing.T) {
	root := canonicalTemp(t)
	writeFile(t, filepath.Join(root, ".git", "config"))
	if err := os.Symlink(filepath.Join(".git", "config"), filepath.Join(root, "shot.png")); err != nil {
		t.Fatal(err)
	}
	if _, err := ResolveFile(root, "shot.png"); !errors.Is(err, ErrNotIndexed) {
		t.Errorf("ResolveFile through a symlink = %v", err)
	}
}

func canonicalTemp(t *testing.T) string {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return root
}
