package contract

// PreviewKind is the preview a file type renders; empty for none.
type PreviewKind string

const (
	PreviewNone     PreviewKind = ""
	PreviewMarkdown PreviewKind = "markdown"
	PreviewImage    PreviewKind = "image"
)

// DefaultDocumentMode is the view a file type opens in.
type DefaultDocumentMode string

const (
	ModePreview DefaultDocumentMode = "preview"
	ModeSource  DefaultDocumentMode = "source"
)

// FileType is a file family's presentation metadata.
//
//contract:rule previewKind == "" => defaultMode == "source"
//contract:rule previewKind != "" => previewLabel != ""
type FileType struct {
	ID           string              `json:"id"`
	Label        string              `json:"label"`
	Extensions   []string            `json:"extensions"`
	Filenames    []string            `json:"filenames"`
	Language     string              `json:"language"`
	PreviewKind  PreviewKind         `json:"previewKind"`
	PreviewLabel string              `json:"previewLabel"`
	DefaultMode  DefaultDocumentMode `json:"defaultMode"`
	Formattable  bool                `json:"formattable"`
}

// TreeNode is one entry of a project's file tree. Unread marks a folder
// whose entries the scan did not read: past the scan budget or gitignored.
// It has no children until read (decision 0206).
//
//contract:rule unread == true => isDir == true
type TreeNode struct {
	FileType string     `json:"fileType"`
	Name     string     `json:"name"`
	Path     string     `json:"path"`
	IsDir    bool       `json:"isDir"`
	Unread   bool       `json:"unread"`
	Open     bool       `json:"open"`
	Selected bool       `json:"selected"`
	Children []TreeNode `json:"children"`
}

// TreeData is GET /api/tree: a project's file tree, read apart from its
// documents so a page shows before a large folder's scan (decision 0192). A
// failed tree still carries its project and the failure in Error.
//
// A read of one folder (Path set) carries that folder's entries in Tree and
// the project's counts after reading it. UnreadFolders lists the unread
// folders gitignore keeps, in tree order, at most MaxUnreadFolders of
// UnreadCount; Budget is the entries the scan reads before it stops, zero
// when All lifted it (decision 0206).
type TreeData struct {
	Project       string     `json:"project"`
	Path          string     `json:"path"`
	Tree          []TreeNode `json:"tree"`
	FileCount     int        `json:"fileCount"`
	Empty         bool       `json:"empty"`
	UnreadFolders []string   `json:"unreadFolders"`
	UnreadCount   int        `json:"unreadCount"`
	Budget        int        `json:"budget"`
	All           bool       `json:"all"`
	Error         string     `json:"error"`
	// ErrorCode classifies Error when it has a code, e.g. CodePrivacyBlocked
	// for a project folder zero cannot read (decision 0146).
	ErrorCode string   `json:"errorCode,omitempty"`
	Warnings  []string `json:"warnings"`
}

// PageData is GET /api/page: a project and, when one is selected, a
// document. Its tree is TreeData (decision 0192). A failed page still
// carries its project and the failure in Error.
//
//contract:rule hasFile == true => documentType != null
type PageData struct {
	// Roots are the served roots.
	Roots []string `json:"roots"`
	// SessionKey keys browser workspace memory: "daemon", or the roots joined.
	SessionKey string `json:"sessionKey"`
	// ViewOnly reports a server that shares files without authentication and
	// so refuses every write and runs no language server (decision 0218).
	ViewOnly bool   `json:"viewOnly"`
	Project  string `json:"project"`
	// ProjectUnavailable reports that the project itself could not be
	// resolved, as opposed to a file within it.
	ProjectUnavailable bool `json:"projectUnavailable"`
	// Broad reports a project folder too broad to scan by default (home,
	// the filesystem root, and the like): its tree waits to be asked for
	// and live updates follow its git state only until then (decision 0194).
	Broad    bool   `json:"broad"`
	RootName string `json:"rootName"`
	// Repository names the project's repository (origin remote, else main
	// worktree folder), empty for a folder.
	Repository string `json:"repository"`
	// Identity is the repository's identity (decision 0188), empty for a
	// folder or a repository without a usable remote.
	Identity    string      `json:"identity"`
	ProjectKind ProjectKind `json:"projectKind"`
	// Branch is the project's checked-out branch, empty for a folder.
	Branch string `json:"branch"`
	// Worktrees counts the repository's checkouts; above 1 it has worktrees.
	Worktrees int    `json:"worktrees"`
	Selected  string `json:"selected"`
	// At is the full commit hash the selected document was read from, or
	// empty for the working tree. Snapshots have Source and Format only.
	At       string `json:"at"`
	Content  string `json:"content"`
	Source   string `json:"source"`
	FileSize int64  `json:"fileSize"`
	HasFile  bool   `json:"hasFile"`
	Error    string `json:"error"`
	// ErrorCode classifies Error when it has a code, e.g. CodePrivacyBlocked
	// for a project folder zero cannot read (decision 0146).
	ErrorCode string `json:"errorCode,omitempty"`
	// DocumentType is the selected document's type; null without one.
	DocumentType        *FileType `json:"documentType"`
	NavigationSupported bool      `json:"navigationSupported"`
	Binary              bool      `json:"binary"`
	TooLarge            bool      `json:"tooLarge"`
	PreviewDisabled     bool      `json:"previewDisabled"`
	// HighlightDisabled: no syntax highlighting (binary, too large, or over
	// the 4 MiB highlight limit); Source shows plain text.
	HighlightDisabled bool   `json:"highlightDisabled"`
	SearchExcluded    bool   `json:"searchExcluded"`
	PreviewError      string `json:"previewError"`
	// Editable reports that the selected document can be saved (decision
	// 0196); EditBlocked says why not when it cannot.
	Editable    bool      `json:"editable"`
	EditBlocked EditBlock `json:"editBlocked"`
	// Revision is the selected working-tree document's content hash, the
	// base a save names; empty without one.
	Revision string `json:"revision"`
}

// EditBlock names why a document cannot be edited (decision 0196); empty
// when it can.
type EditBlock string

const (
	EditAllowed EditBlock = ""
	// EditReadOnlyRoot: the project's root was opened with --read-only.
	EditReadOnlyRoot EditBlock = "readOnlyRoot"
	// EditUnauthenticated: the server listens beyond loopback without
	// authentication, so nothing it serves is written.
	EditUnauthenticated EditBlock = "unauthenticated"
	// EditNoPermission: the file is not writable by zero's user.
	EditNoPermission EditBlock = "noPermission"
	// EditReadOnlyFileSystem: the file lives on a read-only file system.
	EditReadOnlyFileSystem EditBlock = "readOnlyFileSystem"
	// EditSnapshot: the document was read from a commit.
	EditSnapshot EditBlock = "snapshot"
	// EditBinary: the file is binary.
	EditBinary EditBlock = "binary"
	// EditTooLarge: the file is over the 4 MiB edit limit.
	EditTooLarge EditBlock = "tooLarge"
	// EditNotUTF8: the file is not valid UTF-8, so its text would not
	// round-trip.
	EditNotUTF8 EditBlock = "notUTF8"
	// EditMixedLineEndings: the file mixes CRLF and LF line endings.
	EditMixedLineEndings EditBlock = "mixedLineEndings"
)

// SaveDocument is POST /api/save: a working-tree document's new text,
// written only while the file on disk is still BaseRevision. An empty
// BaseRevision recreates a file deleted on disk (decision 0196).
type SaveDocument struct {
	Project      string `json:"project"`
	Path         string `json:"path"`
	BaseRevision string `json:"baseRevision"`
	Content      string `json:"content"`
}

// DocumentSaved answers POST /api/save: the saved content's revision.
type DocumentSaved struct {
	Revision string `json:"revision"`
	Size     int64  `json:"size"`
}

// BufferDiffRequest is POST /api/buffer-diff: unsaved text to compare with
// the document on disk (decision 0196). It answers a DiffResponse whose
// Original is the disk's side, null when the file was deleted, and whose
// Modified is the unsaved text.
type BufferDiffRequest struct {
	Project string `json:"project"`
	Path    string `json:"path"`
	Content string `json:"content"`
}

// FormatResult is GET /api/format: the formatter's text, which the UI
// highlights as Source.
type FormatResult struct {
	Formatted string `json:"formatted"`
}

// SearchDocument is one searchable file's original text.
type SearchDocument struct {
	Path    string `json:"path"`
	Name    string `json:"name"`
	Content string `json:"content"`
}

// SearchDocumentsResponse is GET /api/search-documents: every non-ignored,
// non-binary file within the search limit.
type SearchDocumentsResponse struct {
	Documents []SearchDocument `json:"documents"`
	Warnings  []string         `json:"warnings"`
}
