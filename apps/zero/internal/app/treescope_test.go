package app

import (
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/watch"
	"github.com/flexdinesh/zero/pkg/contract"
)

// budgetApp serves a project whose scan stops at a small budget: the root
// lists a, b, top.md (3), a lists deep, one.md (5), and b waits.
func budgetApp(t *testing.T, watches *watch.Hub) (*App, string) {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for name, content := range map[string]string{
		"top.md":          "top\n",
		"a/one.md":        "one needle\n",
		"a/deep/two.md":   "two needle\n",
		"b/three.md":      "three needle\n",
		"b/c/d/e/deep.md": "deep\n",
		".gitignore":      "dist/\n",
		"dist/out.md":     "out needle\n",
	} {
		writeTestFile(t, filepath.Join(root, filepath.FromSlash(name)), []byte(content))
	}
	if err := os.Mkdir(filepath.Join(root, ".git"), 0o755); err != nil {
		t.Fatal(err)
	}
	roots, err := projects.NewRootSet([]string{root})
	if err != nil {
		t.Fatal(err)
	}
	application, err := New(Config{Roots: roots, Depth: files.Unlimited, TreeBudget: 6, Types: document.Builtins(), Watches: watches,
		WalkthroughDirectory: t.TempDir(), FeedbackDirectory: t.TempDir()})
	if err != nil {
		t.Fatal(err)
	}
	return application, root
}

func searchPaths(t *testing.T, application *App, root string) []string {
	t.Helper()
	response, err := application.Documents.SearchDocuments(root)
	if err != nil {
		t.Fatal(err)
	}
	paths := []string{}
	for _, document := range response.Documents {
		paths = append(paths, document.Path)
	}
	return paths
}

func TestTreeStopsAtTheBudgetAndReadsOpenedFolders(t *testing.T) {
	application, root := budgetApp(t, nil)
	tree, err := application.Documents.Tree(contract.TreeRequest{Project: root})
	if err != nil {
		t.Fatal(err)
	}
	// .gitignore, top.md, a/one.md; dist is gitignored, so not counted.
	if tree.FileCount != 3 || !reflect.DeepEqual(tree.UnreadFolders, []string{"a/deep", "b"}) || tree.UnreadCount != 2 || tree.Budget != 6 || tree.All {
		t.Fatalf("Tree = %+v, want the budget's files and two unread folders", tree)
	}
	if got := searchPaths(t, application, root); !reflect.DeepEqual(got, []string{"a/one.md", ".gitignore", "top.md"}) {
		t.Fatalf("search covers %v, want the scanned files only", got)
	}

	folder, err := application.Documents.Tree(contract.TreeRequest{Project: root, Path: "b"})
	if err != nil {
		t.Fatal(err)
	}
	names := []string{}
	for _, node := range folder.Tree {
		names = append(names, node.Path)
	}
	if folder.Path != "b" || !reflect.DeepEqual(names, []string{"b/c", "b/three.md"}) || folder.FileCount != 5 || !reflect.DeepEqual(folder.UnreadFolders, []string{"a/deep"}) {
		t.Fatalf("Tree(b) = %+v, want b's entries and the project's counts", folder)
	}
	// The opened folder stays read in later scans, and search covers it.
	again, err := application.Documents.Tree(contract.TreeRequest{Project: root})
	if err != nil || again.FileCount != 5 {
		t.Fatalf("Tree after opening b = %+v, %v; want b kept", again, err)
	}
	if got := searchPaths(t, application, root); !reflect.DeepEqual(got, []string{"a/one.md", "b/c/d/e/deep.md", "b/three.md", ".gitignore", "top.md"}) {
		t.Fatalf("search covers %v, want b's files too", got)
	}

	// A gitignored folder reads when opened; search still skips it.
	if dist, err := application.Documents.Tree(contract.TreeRequest{Project: root, Path: "dist"}); err != nil || len(dist.Tree) != 1 || dist.Tree[0].Path != "dist/out.md" {
		t.Fatalf("Tree(dist) = %+v, %v", dist, err)
	}
	for _, path := range searchPaths(t, application, root) {
		if path == "dist/out.md" {
			t.Fatal("search covers a gitignored file")
		}
	}

	if _, err := application.Documents.Tree(contract.TreeRequest{Project: root, Path: "missing"}); kindOf(t, err) != contract.KindNotFound {
		t.Fatalf("Tree(missing) error = %v, want not found", err)
	}
	if _, err := application.Documents.Tree(contract.TreeRequest{Project: root, Path: "../x"}); kindOf(t, err) != contract.KindInvalid {
		t.Fatalf("Tree(../x) error = %v, want invalid", err)
	}
}

func TestTreeAllLiftsTheBudgetForTheProject(t *testing.T) {
	application, root := budgetApp(t, nil)
	tree, err := application.Documents.Tree(contract.TreeRequest{Project: root, All: true})
	if err != nil {
		t.Fatal(err)
	}
	if !tree.All || tree.Budget != 0 || tree.UnreadCount != 0 || tree.FileCount != 6 {
		t.Fatalf("Tree(all) = %+v, want every file outside dist", tree)
	}
	// Without all, the lift stays: one client cannot undo another's.
	if later, err := application.Documents.Tree(contract.TreeRequest{Project: root}); err != nil || !later.All || later.FileCount != 6 {
		t.Fatalf("later Tree = %+v, %v; want the budget still lifted", later, err)
	}
}

func TestDocumentsReadFilesNoScanRead(t *testing.T) {
	application, root := budgetApp(t, nil)
	page, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "b/c/d/e/deep.md"})
	if err != nil || page.Source != "deep\n" {
		t.Fatalf("Page(deep) = %+v, %v; want it read without a scan", page, err)
	}
	if _, err := application.Documents.Page(contract.PageRequest{Project: root, Path: "dist/out.md"}); err != nil {
		t.Fatalf("Page(gitignored) = %v", err)
	}
	if _, err := application.Documents.Page(contract.PageRequest{Project: root, Path: ".git/config"}); err == nil {
		t.Fatal("Page(.git/config) succeeded")
	}
}

func TestOpeningAFolderKeepsTheFollowedIndexAndWatchesIt(t *testing.T) {
	options := watch.DefaultOptions()
	options.Debounce = 30 * time.Millisecond
	options.MaxWait = 200 * time.Millisecond
	hub := watch.NewHub(options)
	t.Cleanup(hub.Close)
	application, root := budgetApp(t, hub)
	var scans atomic.Int32
	scan := application.Documents.scans.scan
	application.Documents.scans.scan = func(root string) (*files.Index, error) {
		scans.Add(1)
		return scan(root)
	}
	subscription, err := application.Events.Subscribe(contract.EventsRequest{Project: root, Lease: "open"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(subscription.Close)
	select {
	case <-subscription.Ready():
	case <-time.After(5 * time.Second):
		t.Fatal("no first status")
	}
	subscription.Next()
	if _, err := application.Documents.Tree(contract.TreeRequest{Project: root}); err != nil {
		t.Fatal(err)
	}
	before := scans.Load()
	if _, err := application.Documents.Tree(contract.TreeRequest{Project: root, Path: "b"}); err != nil {
		t.Fatal(err)
	}
	if tree, err := application.Documents.Tree(contract.TreeRequest{Project: root}); err != nil || tree.FileCount != 5 {
		t.Fatalf("Tree = %+v, %v", tree, err)
	}
	if got := scans.Load(); got != before {
		t.Fatalf("scans = %d after opening b, want the kept index read into, not rescanned (%d)", got, before)
	}

	// A change inside the opened folder reaches the stream.
	writeTestFile(t, filepath.Join(root, "b", "c", "new.md"), []byte("new\n"))
	deadline := time.After(5 * time.Second)
	for {
		select {
		case <-subscription.Ready():
		case <-deadline:
			t.Fatal("no change for a file in the opened folder")
		}
		for _, event := range subscription.Next() {
			if event.Change != nil && (event.Change.Tree || slices.Contains(event.Change.Paths, "b/c/new.md")) {
				return
			}
		}
	}
}
