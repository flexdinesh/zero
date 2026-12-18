package contract

// Committing (decision 0209): the index and HEAD of a checkout, written by
// the git binary.

// CommitBlock is why a checkout takes no commit.
type CommitBlock string

const (
	// CommitAllowed blocks nothing.
	CommitAllowed CommitBlock = ""
	// CommitNotRepository: the project is a folder.
	CommitNotRepository CommitBlock = "notRepository"
	// CommitUnauthenticated: the server listens beyond loopback without
	// authentication.
	CommitUnauthenticated CommitBlock = "unauthenticated"
	// CommitReadOnlyRoot: the root was opened with --read-only.
	CommitReadOnlyRoot CommitBlock = "readOnlyRoot"
	// CommitNoGit: the server's machine has no usable git.
	CommitNoGit CommitBlock = "noGit"
	// CommitOldGit: the server's git is older than zero needs.
	CommitOldGit CommitBlock = "oldGit"
	// CommitNoIdentity: git does not know the author. Staging still works.
	CommitNoIdentity CommitBlock = "noIdentity"
	// CommitConflicts: the index holds unresolved conflicts.
	CommitConflicts CommitBlock = "conflicts"
	// CommitInProgress: a merge, rebase, cherry-pick, or revert is under way.
	CommitInProgress CommitBlock = "inProgress"
)

// CommitOutcome is how an attempt to commit ended.
type CommitOutcome string

const (
	CommitSucceeded CommitOutcome = "committed"
	CommitFailed    CommitOutcome = "failed"
	CommitCancelled CommitOutcome = "cancelled"
)

// CommitAttempt is the last finished commit of a checkout.
//
//contract:rule outcome == "committed" => hash != ""
//contract:rule outcome != "committed" => hash == ""
type CommitAttempt struct {
	// ID tells attempts apart while the server runs.
	ID      int           `json:"id"`
	Outcome CommitOutcome `json:"outcome"`
	Hash    string        `json:"hash"`
	Subject string        `json:"subject"`
	// Output is the end of what git and its hooks printed, as plain text.
	Output string `json:"output"`
	// OutputTruncated reports that Output lacks its start.
	OutputTruncated bool `json:"outputTruncated"`
	// Undoable reports that the commit is still HEAD and on no
	// remote-tracking branch.
	Undoable bool `json:"undoable"`
}

// CommitState is GET /api/commit: whether a checkout can commit, its HEAD,
// and its running or last commit (decision 0209).
type CommitState struct {
	Blocked CommitBlock `json:"blocked"`
	// Branch is empty when HEAD is detached.
	Branch string `json:"branch"`
	// Head is the full hash, empty before the first commit. Message is its
	// whole message, which an amend starts from.
	Head    string `json:"head"`
	Message string `json:"message"`
	// Pushed reports that a remote-tracking branch has HEAD.
	Pushed bool `json:"pushed"`
	// Running reports a commit under way, for Seconds so far.
	Running bool `json:"running"`
	Seconds int  `json:"seconds"`
	// Last is the last commit zero finished here, null when there is none or
	// a later commit replaced it.
	Last *CommitAttempt `json:"last"`
}

// StageRequest is POST /api/stage: it stages or unstages paths of the
// change list, or every change with All. A renamed file stands for both its
// paths. The answer is the new ChangesResponse.
type StageRequest struct {
	Project string   `json:"project"`
	Paths   []string `json:"paths"`
	All     bool     `json:"all"`
	// Stage stages; false unstages.
	Stage bool `json:"stage"`
}

// CommitRequest is POST /api/commit: it commits what is staged while HEAD
// and the index are still the ones Head and StagedRevision name. The answer
// is the CommitState once the commit ends, or a running one when it takes
// longer than a few seconds; GET /api/commit follows it.
type CommitRequest struct {
	Project        string `json:"project"`
	Message        string `json:"message"`
	Head           string `json:"head"`
	StagedRevision string `json:"stagedRevision"`
	// Amend replaces HEAD; nothing need be staged.
	Amend bool `json:"amend"`
	// SignOff adds the author's Signed-off-by line.
	SignOff bool `json:"signOff"`
}

// UndoCommitRequest is POST /api/undo-commit: it moves the branch back from
// Hash, zero's last commit and still HEAD, and keeps its changes staged.
type UndoCommitRequest struct {
	Project string `json:"project"`
	Hash    string `json:"hash"`
}
