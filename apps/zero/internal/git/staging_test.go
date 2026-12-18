package git

import (
	"context"
	"os/exec"
	"reflect"
	"strings"
	"testing"
)

// cli runs the git binary, which makes index states go-git cannot.
func (f *fixture) cli(args ...string) string {
	f.t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		f.t.Skip("git is not installed")
	}
	command := exec.Command("git", append([]string{"-c", "user.name=zero", "-c", "user.email=zero@example.com", "-c", "protocol.file.allow=always"}, args...)...)
	command.Dir = f.dir
	output, err := command.CombinedOutput()
	if err != nil {
		f.t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, output)
	}
	return strings.TrimSpace(string(output))
}

func (f *fixture) staging() Staging {
	f.t.Helper()
	changes, err := f.open().Status(context.Background(), StatusOptions{})
	if err != nil {
		f.t.Fatal(err)
	}
	revision, err := f.open().StagedRevision(context.Background())
	if err != nil {
		f.t.Fatal(err)
	}
	if revision != changes.Staging.Revision {
		f.t.Errorf("StagedRevision = %q; Status says %q", revision, changes.Staging.Revision)
	}
	return changes.Staging
}

func TestStagingRelatesChangesToTheIndex(t *testing.T) {
	f := newFixture(t)
	for _, name := range []string{"staged", "partial", "unstaged", "removed", "half-removed", "reverted", "old", "half-old"} {
		f.write(name, name+" content\n")
	}
	f.commit("staged", "partial", "unstaged", "removed", "half-removed", "reverted", "old", "half-old")
	if staging := f.staging(); staging.Count != 0 || staging.Revision != "" || len(staging.Only) != 0 {
		t.Fatalf("a clean index stages %+v", staging)
	}

	f.write("staged", "new\n")
	f.write("partial", "first\n")
	f.write("reverted", "first\n")
	f.write("created", "created\n")
	f.cli("add", "staged", "partial", "reverted", "created")
	f.write("partial", "second\n")
	f.write("reverted", "reverted content\n")
	f.write("unstaged", "new\n")
	f.write("untracked", "untracked\n")
	f.cli("rm", "-q", "removed")
	// Deleted on disk only.
	f.remove("half-removed")
	f.cli("mv", "old", "new")
	// A rename whose new path alone is staged.
	f.cli("mv", "half-old", "half-new")
	f.cli("reset", "-q", "--", "half-old")

	staging := f.staging()
	want := map[string]Stage{
		"staged": StageAll, "partial": StagePartial, "created": StageAll, "unstaged": StageNone, "untracked": StageNone,
		"removed": StageAll, "half-removed": StageNone, "new": StageAll, "half-new": StagePartial,
	}
	if !reflect.DeepEqual(staging.Stages, want) {
		t.Errorf("stages = %v\nwant %v", staging.Stages, want)
	}
	if want := []Change{{Path: "reverted", Status: Modified}}; !reflect.DeepEqual(staging.Only, want) {
		t.Errorf("only = %+v; want %+v", staging.Only, want)
	}
	if staging.Count != 7 {
		t.Errorf("count = %d; want 7", staging.Count)
	}

	// The revision names staged content: unstaged edits leave it, staged
	// ones move it.
	f.write("unstaged", "newer\n")
	if again := f.staging(); again.Revision != staging.Revision {
		t.Error("an unstaged edit moved the revision")
	}
	f.cli("add", "unstaged")
	if again := f.staging(); again.Revision == staging.Revision {
		t.Error("a staged edit kept the revision")
	}
}

func TestStagingBeforeTheFirstCommitAndIntentToAdd(t *testing.T) {
	f := newFixture(t)
	f.write("a", "a\n")
	f.write("b", "b\n")
	f.cli("add", "a")
	f.cli("add", "--intent-to-add", "b")
	if staging := f.staging(); !reflect.DeepEqual(staging.Stages, map[string]Stage{"a": StageAll, "b": StageNone}) || staging.Count != 1 {
		t.Errorf("staging = %+v", staging)
	}
}

func TestStagingListsSubmodules(t *testing.T) {
	library := newFixture(t)
	library.write("a", "a\n")
	library.commit("a")
	f := newFixture(t)
	f.write("a", "a\n")
	f.commit("a")
	f.cli("submodule", "add", "-q", library.dir, "library")
	staging := f.staging()
	if want := []Change{{Path: "library", Status: Added}}; !reflect.DeepEqual(staging.Only, want) {
		t.Errorf("only = %+v; want %+v", staging.Only, want)
	}
	f.cli("commit", "-qm", "library")
	if staging := f.staging(); staging.Count != 0 || staging.Revision != "" {
		t.Errorf("a committed submodule stages %+v", staging)
	}
}

func TestConflictedAndInProgress(t *testing.T) {
	f := newFixture(t)
	f.write("a", "base\n")
	f.commit("a")
	f.cli("checkout", "-qb", "side")
	f.write("a", "side\n")
	f.cli("commit", "-qam", "side")
	f.cli("checkout", "-q", "-")
	f.write("a", "main\n")
	f.cli("commit", "-qam", "main")
	if conflicted, err := f.open().Conflicted(); err != nil || conflicted || f.open().InProgress() {
		t.Errorf("before a merge: conflicted %v, %v", conflicted, err)
	}
	command := exec.Command("git", "-c", "user.name=zero", "-c", "user.email=zero@example.com", "merge", "side")
	command.Dir = f.dir
	_ = command.Run()
	if conflicted, err := f.open().Conflicted(); err != nil || !conflicted || !f.open().InProgress() {
		t.Errorf("in a conflicted merge: conflicted %v, %v", conflicted, err)
	}
}

func TestPushedFollowsRemoteTrackingBranches(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	f.write("a", "1\n")
	first := f.commit("a")
	f.write("a", "2\n")
	second := f.commit("a")
	pushed := func() []bool {
		t.Helper()
		var result []bool
		for _, hash := range []Hash{Hash(first), Hash(second)} {
			got, err := f.open().Pushed(ctx, hash)
			if err != nil {
				t.Fatal(err)
			}
			result = append(result, got)
		}
		return result
	}
	if got := pushed(); !reflect.DeepEqual(got, []bool{false, false}) {
		t.Errorf("without remotes, pushed = %v", got)
	}
	f.cli("update-ref", "refs/remotes/origin/main", first.String())
	if got := pushed(); !reflect.DeepEqual(got, []bool{true, false}) {
		t.Errorf("with the first pushed, pushed = %v", got)
	}
	f.cli("update-ref", "refs/remotes/origin/main", second.String())
	if got := pushed(); !reflect.DeepEqual(got, []bool{true, true}) {
		t.Errorf("with both pushed, pushed = %v", got)
	}
}
