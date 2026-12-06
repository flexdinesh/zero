package contract

// TreeRequest reads a project's file tree (decision 0192). Path, a folder
// (HTTP: path=), reads that folder's entries instead, and the server keeps
// reading it in later scans. All lifts the scan budget for the project
// while the server runs (HTTP: all=1); without it nothing changes, so one
// client cannot undo another's (decision 0206).
type TreeRequest struct {
	Project string
	Path    string
	All     bool
}

// MaxUnreadFolders bounds TreeData.UnreadFolders (decision 0206).
const MaxUnreadFolders = 500

// PageRequest selects a project and, optionally, one document. Path
// names the document; Required reports that one must be selected (HTTP: the
// path parameter was sent, even empty). At, a full commit hash, reads the
// document from that commit instead of the working tree.
type PageRequest struct {
	Project  string
	Path     string
	At       string
	Required bool
}

// FormatRequest asks for a formattable document's formatted text, from the
// working tree or, with At, a commit.
type FormatRequest struct {
	Project string
	Path    string
	At      string
}

// ImageRequest reads a project image (GET /api/image): from the working
// tree, or with At, a full commit hash, from that commit's tree.
type ImageRequest struct {
	Project string
	Path    string
	At      string
}

// EventsRequest follows a project's live updates (decision 0050) at a lease
// level: "open" (the default when empty) or "watched" (decision 0066).
type EventsRequest struct {
	Project string
	Lease   string
}

// DiffKind names what a diff compares.
type DiffKind string

const (
	// DiffWorking compares the working tree with HEAD.
	DiffWorking DiffKind = ""
	// DiffCommit compares a commit with its first parent.
	DiffCommit DiffKind = "commit"
	// DiffBranch compares a branch with its merge base, or with Uncommitted
	// HEAD's branch's base with the working tree.
	DiffBranch DiffKind = "branch"
	// DiffRange compares a commit range's oldest commit's first parent with
	// its newest commit.
	DiffRange DiffKind = "range"
)

// DiffRequest asks for one changed file's diff (decisions 0024, 0027, 0030,
// 0051, 0083). Path names the file and OldPath a rename's old path. Commit,
// a full hash, applies to commit diffs; Base, Head, and Uncommitted to
// branch diffs, where empty Base and Head mean the default base branch and
// HEAD, and Uncommitted adds the working tree to HEAD's branch; From and
// To, full hashes, to range diffs. IgnoreWhitespace compares lines without
// their leading and trailing whitespace.
type DiffRequest struct {
	Project          string
	Kind             DiffKind
	Path             string
	OldPath          string
	Commit           string
	Base             string
	Head             string
	Uncommitted      bool
	From             string
	To               string
	IgnoreWhitespace bool
}

// CommitsRequest pages history (decision 0027). Range defaults to branch;
// Skip below 0 is invalid; Limit 0 means 50, and otherwise must be from 1 to
// 100; Head, a full hash, pins the walk (empty walks from HEAD); Base names
// the base branch (empty finds the default). Query (at most 256 characters,
// trimmed) keeps commits whose message or author name or email holds it,
// ignoring case, or whose hash starts with it; Path, repository-relative,
// keeps commits that change it against their first parent (decision 0114).
// With either, Skip is the previous page's next.
type CommitsRequest struct {
	Project string
	Range   CommitRange
	Skip    int
	Limit   int
	Head    string
	Base    string
	Query   string
	Path    string
}

// BlameRequest blames one file (decision 0139): Path, as the document's,
// in the working tree or, with At (a full hash), at that commit.
type BlameRequest struct {
	Project string
	Path    string
	At      string
}

// BranchFilesRequest lists a branch's net changes: Base or else the default
// base branch against Head or else HEAD; with Uncommitted, HEAD's against
// the working tree (decision 0051), which allows no Head.
type BranchFilesRequest struct {
	Project     string
	Base        string
	Head        string
	Uncommitted bool
}

// CompareKind names a compare's file list (decision 0035).
type CompareKind string

const (
	CompareWorking CompareKind = "working"
	CompareBranch  CompareKind = "branch"
	CompareCommit  CompareKind = "commit"
	CompareRange   CompareKind = "range"
)

// CompareStatsRequest counts the changed lines of a compare's files: Base,
// Head, and Uncommitted apply to a branch compare, Commit to a commit
// compare, and From and To to a range compare, as their file lists take
// them.
type CompareStatsRequest struct {
	Project     string
	Compare     CompareKind
	Base        string
	Head        string
	Uncommitted bool
	Commit      string
	From        string
	To          string
}

// LanguageServersHeader carries NavigationRequest.LanguageServers over
// HTTP: "on" authorizes starting a language server. Cross-origin browser
// requests need a CORS preflight to send it, which zero never grants.
const LanguageServersHeader = "X-Zero-Language-Servers"

// NavigationRequest asks for a definition or references at a 1-based Line
// and a 0-based UTF-16 Column (decision 0018). LanguageServers authorizes
// starting the file's language server; without it the request fails with
// CodeNavigationDisabled.
type NavigationRequest struct {
	Project         string
	Path            string
	Line            int
	Column          int
	LanguageServers bool
}

// NavigationStatusRequest asks whether a file can navigate. Refresh
// rediscovers server binaries; LanguageServers reports the client's
// setting. Status never starts a server.
type NavigationStatusRequest struct {
	Project         string
	Path            string
	Refresh         bool
	LanguageServers bool
}

// WalkthroughDraft is POST /api/walkthroughs: a walkthrough as an agent
// submits it (decision 0047). Project is a project ID; a missing ID is
// generated from the title, an existing one replaced. Open asks the server
// to show it (HTTP only: the server's browser opener); it is not stored.
type WalkthroughDraft struct {
	Project string                 `json:"project"`
	ID      string                 `json:"id,omitempty"`
	Title   string                 `json:"title"`
	Summary string                 `json:"summary,omitempty"`
	Steps   []WalkthroughDraftStep `json:"steps"`
	Open    bool                   `json:"open,omitempty"`
}

// WalkthroughDraftStep is a draft's step: WalkthroughStep without its
// rendered body.
type WalkthroughDraftStep struct {
	Title string                 `json:"title"`
	Body  string                 `json:"body,omitempty"`
	File  *WalkthroughFileTarget `json:"file,omitempty"`
	Diff  *WalkthroughDiffTarget `json:"diff,omitempty"`
}

// FeedbackRequest reads one branch's feedback (decision 0120): ID, or else
// the feedback of Compare's head branch (a branch compare's Head), or else of
// HEAD's branch. Compare, when set, is what the threads' locations resolve
// against; without it they resolve against the working tree.
type FeedbackRequest struct {
	Project string
	ID      string
	Compare *FeedbackCompare
}

// FeedbackListRequest lists a project's repository's feedback, one per
// branch.
type FeedbackListRequest struct {
	Project string
}

// FeedbackThreadDraft is POST /api/feedback-threads: a new thread with its
// first message. The feedback is ID's, or else Compare's head branch's, or
// else HEAD's branch's, created when missing. Lines is an inclusive, 1-based
// [start, end] of Side in Compare (or the working tree without one), absent
// for a file-level thread; the server records the anchored text, context,
// and blob. Author defaults to user over HTTP and to agent from the CLI.
type FeedbackThreadDraft struct {
	Project string           `json:"project"`
	ID      string           `json:"id,omitempty"`
	Compare *FeedbackCompare `json:"compare,omitempty"`
	Path    string           `json:"path"`
	Side    FeedbackSide     `json:"side,omitempty"`
	Lines   []int            `json:"lines,omitempty"`
	Body    string           `json:"body"`
	Author  FeedbackAuthor   `json:"author,omitempty"`
	Name    string           `json:"name,omitempty"`
	// Visual makes a visual thread (decision 0176) and excludes Path, Side,
	// Lines, and Compare.
	Visual *FeedbackVisualDraft `json:"visual,omitempty"`
}

// FeedbackVisualDraft is a new visual thread's target: an upload staged for
// the project's repository (POST /api/feedback-attachments), a rectangle in
// its image pixels, and optionally the page (Localhost is the server's to
// set) and an element hint, which needs Page.
type FeedbackVisualDraft struct {
	Attachment string             `json:"attachment"`
	Rect       FeedbackRect       `json:"rect"`
	Page       *FeedbackPageDraft `json:"page,omitempty"`
	Element    *FeedbackElement   `json:"element,omitempty"`
}

// FeedbackPageDraft is FeedbackPage as a client sends it, without
// Localhost.
type FeedbackPageDraft struct {
	URL      string           `json:"url"`
	Title    string           `json:"title,omitempty"`
	Viewport FeedbackViewport `json:"viewport"`
	Scroll   FeedbackScroll   `json:"scroll"`
	Clip     *FeedbackRect    `json:"clip,omitempty"`
	// ColorScheme is the scheme the page showed in (decision 0184).
	ColorScheme FeedbackColorScheme `json:"colorScheme,omitempty"`
}

// FeedbackAttachmentRequest names one attachment of a project's feedback:
// GET /api/feedback-attachment (decision 0176).
type FeedbackAttachmentRequest struct {
	Project    string
	ID         string
	Attachment string
}

// FeedbackMessageDraft is POST /api/feedback-messages: a reply to thread
// Thread of feedback ID, a status change, or both. An empty Body needs a
// Status. A user reply without a status reopens a closed thread.
// Attachment is an upload staged for the project's repository (POST
// /api/feedback-attachments) to attach as the message's image (decision
// 0197).
type FeedbackMessageDraft struct {
	Project    string         `json:"project"`
	ID         string         `json:"id"`
	Thread     int            `json:"thread"`
	Body       string         `json:"body,omitempty"`
	Status     FeedbackStatus `json:"status,omitempty"`
	Author     FeedbackAuthor `json:"author,omitempty"`
	Name       string         `json:"name,omitempty"`
	Attachment string         `json:"attachment,omitempty"`
}

// FeedbackDeleteRequest is DELETE /api/feedback-threads (Thread set) or
// DELETE /api/feedback (the whole feedback).
type FeedbackDeleteRequest struct {
	Project string
	ID      string
	Thread  int
}

// RootRequest is the body of POST /api/roots: serve Path, an absolute
// directory on the server's host (decision 0146).
type RootRequest struct {
	Path string `json:"path"`
}
