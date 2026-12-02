package app

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"sync"
	"unicode/utf8"

	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/git"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Editing (decision 0196): a working-tree text document within the edit
// limit can be saved unless the server, its root, the file's text, or the
// file system forbids it. Page reports which; Save checks again.

// EditLimit is the largest document zero edits, the highlight and preview
// limit.
const EditLimit = document.PreviewLimit

// Editing messages.
const (
	FileUnavailableMessage = "That file is unavailable."
	FileChangedMessage     = "The file changed on disk since it was opened."
	FileDeletedMessage     = "The file was deleted on disk since it was opened."
)

// readOnlyMessages say why a save was refused, by its block.
var readOnlyMessages = map[contract.EditBlock]string{
	contract.EditUnauthenticated:    "This server shares files without authentication, so it saves nothing.",
	contract.EditReadOnlyRoot:       "This folder was opened read-only.",
	contract.EditReadOnlyFileSystem: "This file is on a read-only file system.",
	contract.EditNoPermission:       "zero doesn't have permission to write this file.",
}

// revision is a document's content hash: the base a save names.
func revision(content []byte) string {
	sum := sha256.Sum256(content)
	return hex.EncodeToString(sum[:])
}

// mixedLineEndings reports whether content has both a CRLF and a lone LF.
func mixedLineEndings(content []byte) bool {
	crlf := bytes.Count(content, []byte("\r\n"))
	return crlf > 0 && bytes.Count(content, []byte("\n")) > crlf
}

// textBlock is why text within the edit limit cannot be edited.
func textBlock(content []byte) contract.EditBlock {
	switch {
	case !utf8.Valid(content):
		return contract.EditNotUTF8
	case mixedLineEndings(content):
		return contract.EditMixedLineEndings
	}
	return contract.EditAllowed
}

// serverBlock is why nothing under root may be written, whatever the file:
// a server without authentication beyond loopback, or a read-only root.
func (s *state) serverBlock(root string) contract.EditBlock {
	switch {
	case s.config.Unauthenticated:
		return contract.EditUnauthenticated
	case s.config.Roots.ReadOnly(root):
		return contract.EditReadOnlyRoot
	}
	return contract.EditAllowed
}

// writeBlock is why files.Writable refused, with err; none for nil.
func writeBlock(err error) contract.EditBlock {
	switch {
	case err == nil:
		return contract.EditAllowed
	case files.ReadOnlyFileSystem(err):
		return contract.EditReadOnlyFileSystem
	}
	return contract.EditNoPermission
}

func readOnly(block contract.EditBlock) *Error {
	return &Error{Kind: contract.KindForbidden, Code: contract.CodeReadOnly, Message: readOnlyMessages[block]}
}

// editability is whether a read document can be edited, and its revision
// when it is working-tree text within the edit limit. The first block that
// applies wins: snapshot, the server's, binary, too large, the text's, then
// the file system's.
func (d *Documents) editability(root, at, resolved string, file indexedFile) (contract.EditBlock, string) {
	if at != "" {
		return contract.EditSnapshot, ""
	}
	text := !file.binary && !file.tooLarge && file.size <= EditLimit && len(file.source) <= EditLimit
	current := ""
	if text {
		current = revision(file.source)
	}
	if block := d.serverBlock(root); block != contract.EditAllowed {
		return block, current
	}
	switch {
	case file.binary:
		return contract.EditBinary, current
	case !text:
		return contract.EditTooLarge, current
	}
	if block := textBlock(file.source); block != contract.EditAllowed {
		return block, current
	}
	return writeBlock(files.Writable(resolved)), current
}

// checkSaved refuses content zero would not save: too large, not UTF-8,
// binary, or with mixed line endings.
func checkSaved(content []byte) error {
	switch {
	case len(content) > EditLimit:
		return fail(contract.KindTooLarge, fmt.Sprintf("zero saves files of up to %d MiB.", EditLimit>>20))
	case !utf8.Valid(content):
		return fail(contract.KindInvalid, "The text is not valid UTF-8.")
	case document.IsBinary(content):
		return fail(contract.KindUnprocessable, "The text has a NUL byte, so it would save as a binary file.")
	case mixedLineEndings(content):
		return fail(contract.KindUnprocessable, "The text mixes CRLF and LF line endings.")
	}
	return nil
}

// editTarget is where a document is on disk: an indexed file, or, for a
// path a scan would index, a file that exists unindexed or is missing.
// Missing with an empty name means its folder is missing too.
type editTarget struct {
	name    string
	missing bool
}

// target resolves a document path within root as reads do: indexed, or in
// a scan's scope (files.ResolveInScope) when the index does not have it.
func (d *Documents) target(root, name string) (editTarget, error) {
	if name == "" {
		return editTarget{}, fail(contract.KindInvalid, NoFileMessage)
	}
	index, err := d.scan(root)
	if err != nil {
		return editTarget{}, scanError(root, err)
	}
	resolved, err := index.Resolve(name)
	if err == nil {
		return editTarget{name: resolved}, nil
	}
	if errors.Is(err, files.ErrPathEscape) {
		return editTarget{}, fail(contract.KindInvalid, FileUnavailableMessage)
	}
	resolved, err = files.ResolveInScope(root, name, d.config.Depth)
	switch {
	case errors.Is(err, files.ErrPathEscape):
		return editTarget{}, fail(contract.KindInvalid, FileUnavailableMessage)
	case errors.Is(err, fs.ErrNotExist):
		return editTarget{missing: true}, nil
	case err != nil:
		return editTarget{}, fail(contract.KindNotFound, FileUnavailableMessage)
	}
	info, err := os.Lstat(resolved)
	switch {
	case err == nil && info.Mode().IsRegular():
		return editTarget{name: resolved}, nil
	case errors.Is(err, fs.ErrNotExist):
		return editTarget{name: resolved, missing: true}, nil
	}
	return editTarget{}, fail(contract.KindNotFound, FileUnavailableMessage)
}

// readCurrent reads name up to one byte past the edit limit; missing
// reports that it is gone.
func (d *Documents) readCurrent(name string) (content []byte, missing bool, err error) {
	file, err := d.config.OpenFile(name)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, true, nil
	}
	if err != nil {
		return nil, false, err
	}
	defer func() { _ = file.Close() }()
	content, err = io.ReadAll(io.LimitReader(file, EditLimit+1))
	return content, false, err
}

// Save writes a working-tree document's text while the file on disk is
// still BaseRevision (decision 0196). An empty BaseRevision recreates a
// file deleted on disk, in a folder that still exists. Refusals: an
// invalid path, project, or text; a read-only server, root, file, or file
// system (forbidden, CodeReadOnly); a file changed or deleted since its base
// (conflict, CodeFileChanged or CodeFileDeleted). Saves of one file run one
// at a time.
func (d *Documents) Save(request contract.SaveDocument) (contract.DocumentSaved, error) {
	project, err := d.projectWorkspace(request.Project)
	if err != nil {
		return contract.DocumentSaved{}, err
	}
	if block := d.serverBlock(project.Root); block != contract.EditAllowed {
		return contract.DocumentSaved{}, readOnly(block)
	}
	content := []byte(request.Content)
	if err := checkSaved(content); err != nil {
		return contract.DocumentSaved{}, err
	}
	target, err := d.target(project.Root, request.Path)
	if err != nil {
		return contract.DocumentSaved{}, err
	}
	if target.name == "" {
		if request.BaseRevision != "" {
			return contract.DocumentSaved{}, &Error{Kind: contract.KindConflict, Code: contract.CodeFileDeleted, Message: FileDeletedMessage}
		}
		return contract.DocumentSaved{}, fail(contract.KindNotFound, "The folder of that file no longer exists.")
	}
	unlock := d.saves.lock(target.name)
	defer unlock()

	missing := target.missing
	if !missing {
		// A file deleted since it resolved is recreated below, or conflicts.
		if err := files.Writable(target.name); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return contract.DocumentSaved{}, readOnly(writeBlock(err))
		}
		current, gone, err := d.readCurrent(target.name)
		if err != nil {
			return contract.DocumentSaved{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", request.Path, err))
		}
		missing = gone
		if !gone && (request.BaseRevision == "" || revision(current) != request.BaseRevision) {
			return contract.DocumentSaved{}, &Error{Kind: contract.KindConflict, Code: contract.CodeFileChanged, Message: FileChangedMessage}
		}
	}
	if missing {
		if request.BaseRevision != "" {
			return contract.DocumentSaved{}, &Error{Kind: contract.KindConflict, Code: contract.CodeFileDeleted, Message: FileDeletedMessage}
		}
		err = files.CreateFile(target.name, content)
		if errors.Is(err, fs.ErrExist) {
			return contract.DocumentSaved{}, &Error{Kind: contract.KindConflict, Code: contract.CodeFileChanged, Message: FileChangedMessage}
		}
	} else {
		err = files.WriteFile(target.name, content)
	}
	if err != nil {
		return contract.DocumentSaved{}, writeFailure(request.Path, err)
	}
	return contract.DocumentSaved{Revision: revision(content), Size: int64(len(content))}, nil
}

// writeFailure explains a failed write: read-only when the file system or
// permissions refused it.
func writeFailure(name string, err error) error {
	switch {
	case files.ReadOnlyFileSystem(err):
		return readOnly(contract.EditReadOnlyFileSystem)
	case errors.Is(err, fs.ErrPermission):
		return readOnly(contract.EditNoPermission)
	}
	return fail(contract.KindInternal, fmt.Sprintf("Could not save %s: %v", name, err))
}

// BufferDiff diffs unsaved text (Modified) against the document on disk
// (Original), read under the 0004 limits (decision 0196). A document
// deleted on disk has no Original and is added; otherwise it is modified.
// Paths resolve as reads do; the text is at most EditLimit.
func (d *Documents) BufferDiff(request contract.BufferDiffRequest) (contract.DiffResponse, error) {
	project, err := d.projectWorkspace(request.Project)
	if err != nil {
		return contract.DiffResponse{}, err
	}
	if len(request.Content) > EditLimit {
		return contract.DiffResponse{}, fail(contract.KindTooLarge, fmt.Sprintf("zero compares text of up to %d MiB.", EditLimit>>20))
	}
	target, err := d.target(project.Root, request.Path)
	if err != nil {
		return contract.DiffResponse{}, err
	}
	fileType, documentType := d.documentTypeOf(request.Path)
	var original *sideText
	if !target.missing {
		info, err := os.Stat(target.name)
		if err == nil {
			original, err = readDiffSide(info.Size(), func() (io.ReadCloser, error) { return d.config.OpenFile(target.name) }, fileType)
		}
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return contract.DiffResponse{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", request.Path, err))
		}
	}
	content := request.Content
	modified := &sideText{side: &contract.DiffSide{Size: int64(len(content))}}
	if !fileType.HasTextSource() || document.IsBinary([]byte(content)) {
		modified.side.Binary = true
	} else {
		modified.side.Content = &content
		modified.text = []byte(content)
	}
	status := git.Modified
	if original == nil {
		status = git.Added
	}
	return diffResponse(git.Change{Path: request.Path, Status: status}, documentType, original, modified, false), nil
}

// pathLocks serializes saves per absolute path; a path's lock lives while
// a save holds or waits for it.
type pathLocks struct {
	mu   sync.Mutex
	held map[string]*pathLock
}

type pathLock struct {
	sync.Mutex
	users int
}

// lock takes name's lock and returns its release.
func (l *pathLocks) lock(name string) (unlock func()) {
	l.mu.Lock()
	if l.held == nil {
		l.held = map[string]*pathLock{}
	}
	held := l.held[name]
	if held == nil {
		held = &pathLock{}
		l.held[name] = held
	}
	held.users++
	l.mu.Unlock()
	held.Lock()
	return func() {
		held.Unlock()
		l.mu.Lock()
		held.users--
		if held.users == 0 {
			delete(l.held, name)
		}
		l.mu.Unlock()
	}
}
