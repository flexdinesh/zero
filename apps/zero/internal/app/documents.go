package app

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path"
	"path/filepath"
	"strings"

	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/git"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Commit document messages.
const (
	CommitUnavailableMessage = "That commit is unavailable."
	InvalidCommitMessage     = "That commit hash is invalid."
	// CommitFileUnavailableMessage reports an unknown commit, or a path the
	// commit does not have.
	CommitFileUnavailableMessage = "That file is unavailable at that commit."
)

// Documents reads project trees, documents, formatted views, search text,
// and raw image bytes. Every operation rescans the project it names.
type Documents struct{ *state }

// indexedFile is a read of an indexed file. Binary files keep only the
// sniffed prefix; files over the read limit are not read.
type indexedFile struct {
	source   []byte
	size     int64
	binary   bool
	tooLarge bool
}

// RawFile is an open file and the media type it is served as. The caller
// closes File.
type RawFile struct {
	File      fs.File
	MediaType string
}

// readIndexed reads a resolved file unless it is larger than limit (when
// limit >= 0). Binary files stop after the sniffed prefix; types without a
// text source are binary without reading content.
func (d *Documents) readIndexed(resolved string, fileType document.Type, limit int64) (indexedFile, error) {
	file, err := d.config.OpenFile(resolved)
	if err != nil {
		return indexedFile{}, err
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil {
		return indexedFile{}, err
	}
	result := indexedFile{size: info.Size()}
	if limit >= 0 && result.size > limit {
		result.tooLarge = true
		return result, nil
	}
	if !fileType.HasTextSource() {
		result.binary = true
		return result, nil
	}
	text, binary, err := document.ReadText(file, limit)
	if err != nil {
		return indexedFile{}, err
	}
	result.binary = binary
	if !binary {
		result.source = text
	}
	return result, nil
}

// readCommitDocument reads name from the commit at, a full hash, under the
// same limits as readIndexed.
func readCommitDocument(root, at, name string, fileType document.Type, limit int64) (indexedFile, error) {
	hash, ok := git.ParseHash(at)
	if !ok {
		return indexedFile{}, fail(contract.KindInvalid, InvalidCommitMessage)
	}
	repo, err := git.Open(root)
	if errors.Is(err, git.ErrNotRepository) {
		return indexedFile{}, fail(contract.KindNotFound, CommitUnavailableMessage)
	}
	if err != nil {
		return indexedFile{}, fail(contract.KindInternal, "Couldn't read git history: "+err.Error())
	}
	defer func() { _ = repo.Close() }()
	blob, err := repo.CommitBlob(hash, name)
	if errors.Is(err, git.ErrUnavailable) {
		return indexedFile{}, fail(contract.KindNotFound, CommitFileUnavailableMessage)
	}
	if err != nil {
		return indexedFile{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", name, err))
	}
	file := indexedFile{size: blob.Size}
	if limit >= 0 && file.size > limit {
		file.tooLarge = true
		return file, nil
	}
	if !fileType.HasTextSource() {
		file.binary = true
		return file, nil
	}
	reader, err := blob.Open()
	if err != nil {
		return indexedFile{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", name, err))
	}
	defer func() { _ = reader.Close() }()
	text, binary, err := document.ReadText(reader, limit)
	if err != nil {
		return indexedFile{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", name, err))
	}
	file.binary = binary
	if !binary {
		file.source = text
	}
	return file, nil
}

// ImageFile is an open image, its size, and the media type it is served
// as. The caller closes Content.
type ImageFile struct {
	Content   io.ReadCloser
	Size      int64
	MediaType string
}

// OpenImage opens a project image of an image media type. From the working
// tree it is any such file within the project, indexed or not
// (root-confined), as Markdown image dependencies need. With At, a full
// commit hash, it is the file that commit's tree has at the path, up to
// contract.MaxImageBytes (decision 0116). An invalid hash is invalid, a
// larger image at a commit too large, and every other failure not found.
func (d *Documents) OpenImage(request contract.ImageRequest) (ImageFile, error) {
	notFound := fail(contract.KindNotFound, contract.ImageUnavailableMessage)
	mediaType, ok := d.config.Types.MediaType(request.Path)
	if !ok {
		return ImageFile{}, notFound
	}
	project, err := d.projectWorkspace(request.Project)
	if err != nil {
		return ImageFile{}, notFound
	}
	if request.At != "" {
		return openCommitImage(project.Root, request.At, request.Path, mediaType)
	}
	resolved, err := files.ResolveFile(project.Root, request.Path)
	if err != nil {
		return ImageFile{}, notFound
	}
	file, err := d.config.OpenFile(resolved)
	if err != nil {
		return ImageFile{}, notFound
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return ImageFile{}, notFound
	}
	return ImageFile{Content: file, Size: info.Size(), MediaType: mediaType}, nil
}

// openCommitImage opens the image name in the tree of the commit at. The
// repository stays open until the image is closed.
func openCommitImage(root, at, name, mediaType string) (ImageFile, error) {
	hash, ok := git.ParseHash(at)
	if !ok {
		return ImageFile{}, fail(contract.KindInvalid, InvalidCommitMessage)
	}
	notFound := fail(contract.KindNotFound, contract.ImageUnavailableMessage)
	repo, err := git.Open(root)
	if errors.Is(err, git.ErrNotRepository) {
		return ImageFile{}, notFound
	}
	if err != nil {
		return ImageFile{}, fail(contract.KindInternal, "Couldn't read git history: "+err.Error())
	}
	blob, err := repo.CommitBlob(hash, name)
	switch {
	case errors.Is(err, git.ErrUnavailable):
		_ = repo.Close()
		return ImageFile{}, notFound
	case err != nil:
		_ = repo.Close()
		return ImageFile{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", name, err))
	case blob.Size > contract.MaxImageBytes:
		_ = repo.Close()
		return ImageFile{}, fail(contract.KindTooLarge, contract.ImageTooLargeMessage)
	}
	reader, err := blob.Open()
	if err != nil {
		_ = repo.Close()
		return ImageFile{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", name, err))
	}
	return ImageFile{Content: blobReader{ReadCloser: reader, repo: repo}, Size: blob.Size, MediaType: mediaType}, nil
}

// blobReader reads a blob and closes its repository with it.
type blobReader struct {
	io.ReadCloser
	repo *git.Repository
}

func (r blobReader) Close() error {
	err := r.ReadCloser.Close()
	if closeErr := r.repo.Close(); err == nil {
		err = closeErr
	}
	return err
}

// ReadImage reads an image OpenImage opens, up to contract.MaxImageBytes.
func (d *Documents) ReadImage(request contract.ImageRequest) (contract.Image, error) {
	image, err := d.OpenImage(request)
	if err != nil {
		return contract.Image{}, err
	}
	defer func() { _ = image.Content.Close() }()
	tooLarge := fail(contract.KindTooLarge, contract.ImageTooLargeMessage)
	if image.Size > contract.MaxImageBytes {
		return contract.Image{}, tooLarge
	}
	content, err := io.ReadAll(io.LimitReader(image.Content, contract.MaxImageBytes+1))
	if err != nil {
		return contract.Image{}, fail(contract.KindInternal, fmt.Sprintf("Could not read %s: %v", request.Path, err))
	}
	if len(content) > contract.MaxImageBytes {
		return contract.Image{}, tooLarge
	}
	return contract.Image{MediaType: image.MediaType, Content: content}, nil
}

// OpenRaw opens an image-preview file in scope, read by a scan or not
// (decision 0206). A missing project or file is not found; a type with no
// media type is unsupported.
func (d *Documents) OpenRaw(projectID, name string) (RawFile, error) {
	notFound := fail(contract.KindNotFound, "That file is unavailable.")
	project, err := d.projectWorkspace(projectID)
	if err != nil {
		return RawFile{}, notFound
	}
	resolved, err := files.ResolveInRoot(project.Root, name)
	if err != nil {
		return RawFile{}, notFound
	}
	mediaType, ok := d.config.Types.MediaType(name)
	if !ok {
		return RawFile{}, fail(contract.KindUnsupported, "unsupported media type")
	}
	file, err := d.config.OpenFile(resolved)
	if err != nil {
		return RawFile{}, notFound
	}
	return RawFile{File: file, MediaType: mediaType}, nil
}

// SearchDocuments returns the original text of every non-ignored, non-binary
// file within the search limit; unreadable files become warnings.
func (d *Documents) SearchDocuments(projectID string) (contract.SearchDocumentsResponse, error) {
	project, err := d.projectWorkspace(projectID)
	if err != nil {
		return contract.SearchDocumentsResponse{}, err
	}
	index, err := d.scan(project.Root)
	if err != nil {
		return contract.SearchDocumentsResponse{}, scanError(project.Root, err)
	}
	response := contract.SearchDocumentsResponse{
		Documents: make([]contract.SearchDocument, 0, len(index.Files)),
		Warnings:  warningStrings(index.Warnings),
	}
	for _, indexedPath := range index.Files {
		if index.Ignored(indexedPath) {
			continue
		}
		resolved, err := index.Resolve(indexedPath)
		if err != nil {
			response.Warnings = append(response.Warnings, fmt.Sprintf("%s: %v", indexedPath, err))
			continue
		}
		family := d.config.Types.Lookup(indexedPath)
		file, err := d.readIndexed(resolved, family.Type(), document.SearchLimit)
		if err != nil {
			response.Warnings = append(response.Warnings, fmt.Sprintf("%s: %v", indexedPath, err))
			continue
		}
		if file.tooLarge || file.binary {
			continue
		}
		// Search reads original text, as VS Code does, so matches map to source lines.
		response.Documents = append(response.Documents, contract.SearchDocument{
			Path:    indexedPath,
			Name:    path.Base(indexedPath),
			Content: string(file.source),
		})
	}
	return response, nil
}

// Format returns the on-demand formatted view of a formattable file, from
// the working tree or a commit.
func (d *Documents) Format(request contract.FormatRequest) (contract.FormatResult, error) {
	project, err := d.projectWorkspace(request.Project)
	if err != nil {
		return contract.FormatResult{}, err
	}
	family := d.config.Types.Lookup(request.Path)
	fileType := family.Type()
	unformattable := fail(contract.KindInvalid, fileType.Label+" files cannot be formatted.")
	var file indexedFile
	if request.At != "" {
		if !fileType.Formattable {
			return contract.FormatResult{}, unformattable
		}
		file, err = readCommitDocument(project.Root, request.At, request.Path, fileType, document.PreviewLimit)
		if err != nil {
			return contract.FormatResult{}, err
		}
	} else {
		resolved, err := files.ResolveInRoot(project.Root, request.Path)
		if err != nil {
			return contract.FormatResult{}, fail(contract.KindNotFound, "That file is unavailable.")
		}
		if !fileType.Formattable {
			return contract.FormatResult{}, unformattable
		}
		file, err = d.readIndexed(resolved, fileType, document.PreviewLimit)
		if err != nil {
			return contract.FormatResult{}, fail(contract.KindInternal, err.Error())
		}
	}
	if file.tooLarge {
		return contract.FormatResult{}, fail(contract.KindTooLarge, "File is too large to format.")
	}
	if file.binary {
		return contract.FormatResult{}, fail(contract.KindUnprocessable, "binary files cannot be formatted")
	}
	formatted, err := family.Format(file.source)
	if err != nil {
		return contract.FormatResult{}, fail(contract.KindUnprocessable, err.Error())
	}
	return contract.FormatResult{Formatted: string(formatted)}, nil
}

// Tree reads a project's file tree (GET /api/tree). It always returns a
// tree; a failure also returns the *Error whose message the tree carries.
// Nodes carry no selection: the tree is read once per project, apart from
// its documents (decision 0192). The scan stops at the tree budget, and a
// broad project's at its top level; request.All lifts both for the project
// while the server runs. request.Path reads one folder, which later scans
// keep reading (decision 0206).
func (d *Documents) Tree(request contract.TreeRequest) (contract.TreeData, error) {
	project, err := ResolveProject(d.config.Roots.List(), request.Project)
	if err != nil {
		failure := AsError(err)
		return contract.TreeData{Project: request.Project, Path: request.Path, Tree: []contract.TreeNode{}, UnreadFolders: []string{}, Error: failure.Message, ErrorCode: failure.Code, Warnings: []string{}}, failure
	}
	failed := func(err error) (contract.TreeData, error) {
		var failure *Error
		if !errors.As(err, &failure) {
			failure = scanError(project.Root, err)
		}
		return contract.TreeData{Project: project.ID, Path: request.Path, Tree: []contract.TreeNode{}, UnreadFolders: []string{}, Error: failure.Message, ErrorCode: failure.Code, Warnings: []string{}}, failure
	}
	if request.All && d.scopes.liftBudget(project.Root) {
		d.relist(project.Root)
	}
	index, err := d.scan(project.Root)
	if err != nil {
		return failed(err)
	}
	entries := index.Tree.Children
	if request.Path != "" {
		name := path.Clean(filepath.ToSlash(request.Path))
		if name == "." || name == ".." || strings.HasPrefix(name, "../") || strings.HasPrefix(name, "/") {
			return failed(fail(contract.KindInvalid, "That folder is not in this project."))
		}
		index = d.readFolder(project.Root, index, name)
		folder, ok := index.Folder(name)
		if !ok {
			return failed(fail(contract.KindNotFound, "That folder is unavailable."))
		}
		entries = folder.Children
	}
	unread := index.Unread()
	shown := unread[:min(len(unread), contract.MaxUnreadFolders)]
	options := d.scanOptions(project.Root)
	return contract.TreeData{
		Project:       project.ID,
		Path:          request.Path,
		Tree:          d.makeTree(entries, ""),
		FileCount:     len(index.Files),
		Empty:         len(index.Files) == 0,
		UnreadFolders: append([]string{}, shown...),
		UnreadCount:   len(unread),
		Budget:        max(options.Budget, 0),
		All:           d.scopes.all(project.Root),
		Warnings:      warningStrings(index.Warnings),
	}, nil
}

// readFolder reads the folder name into a copy of root's index, keeps
// reading it in root's later scans, keeps the copy in place of a kept
// index, and follows what the folder adds to live updates (decision 0206).
func (d *Documents) readFolder(root string, index *files.Index, name string) *files.Index {
	read := index.WithFolder(name, OpenFolderBudget)
	before, after := d.scopes.open(root, name)
	if before != after {
		d.scans.replace(root, before, after, read)
		d.relist(root)
	}
	return read
}

// relist tells live updates that what root's scan reads changed.
func (s *state) relist(root string) {
	if s.config.Watches != nil {
		s.config.Watches.Relist(root)
	}
}

// Page reads a project and, when request.Path is set, that document: from
// the working tree, or with At (a full commit hash) from that commit. It
// reads no tree (Tree does, decision 0192), so a page without a working-tree
// document never scans the project. It always returns a page; a failure also
// returns the *Error whose message the page carries.
func (d *Documents) Page(request contract.PageRequest) (contract.PageData, error) {
	roots := d.config.Roots.List()
	selected, at := request.Path, request.At
	project, err := ResolveProject(roots, request.Project)
	if err != nil {
		failure := AsError(err)
		return contract.PageData{
			Roots:              roots,
			SessionKey:         d.sessionKey(roots),
			ViewOnly:           d.config.Unauthenticated,
			Project:            request.Project,
			ProjectUnavailable: true,
			ProjectKind:        contract.ProjectFolder,
			Selected:           selected,
			Error:              failure.Message,
		}, failure
	}
	checkout := projects.Inspect(project.Root)
	data := contract.PageData{
		Roots:       roots,
		SessionKey:  d.sessionKey(roots),
		ViewOnly:    d.config.Unauthenticated,
		Project:     project.ID,
		RootName:    filepath.Base(project.Root),
		Repository:  checkout.Repository,
		Identity:    checkout.Identity,
		ProjectKind: contract.ProjectKind(checkout.Kind),
		Branch:      checkout.Branch,
		Worktrees:   checkout.Worktrees,
		Selected:    selected,
		Broad:       projects.Broad(project.Root),
	}
	// A folder zero cannot read explains itself without a scan (0146).
	if err := CheckFolder(project.Root); err != nil {
		failure := AsError(err)
		data.Error, data.ErrorCode = failure.Message, failure.Code
		return data, failure
	}
	if (request.Required || at != "") && selected == "" {
		data.Error = "No file was selected."
		return data, fail(contract.KindInvalid, data.Error)
	}
	if selected == "" {
		return data, nil
	}

	family := d.config.Types.Lookup(selected)
	fileType := family.Type()
	var file indexedFile
	var resolved string
	if at != "" {
		// A commit document is read from git, repository-scoped as history
		// is; it has no preview content and no code navigation.
		data.At = at
		file, err = readCommitDocument(project.Root, at, selected, fileType, document.DisplayReadLimit(fileType))
		if err != nil {
			failure := AsError(err)
			data.Error = failure.Message
			return data, failure
		}
	} else {
		// Any file in scope opens, read by a scan or not (decision 0206).
		resolved, err = files.ResolveInRoot(project.Root, selected)
		if err != nil {
			kind := contract.KindNotFound
			if errors.Is(err, files.ErrPathEscape) {
				kind = contract.KindInvalid
			}
			data.Error = "That file is unavailable. Choose another file."
			return data, fail(kind, data.Error)
		}
		file, err = d.readIndexed(resolved, fileType, document.DisplayReadLimit(fileType))
		if err != nil {
			data.Error = fmt.Sprintf("Could not read %s: %v", selected, err)
			return data, fail(contract.KindInternal, data.Error)
		}
		data.NavigationSupported = d.navigationSupported(fileType.ID)
	}
	data.EditBlocked, data.Revision = d.editability(project.Root, at, resolved, file)
	data.Editable = data.EditBlocked == contract.EditAllowed
	documentType := fileTypeContract(fileType)
	data.DocumentType = &documentType
	data.FileSize = file.size
	data.HasFile = true
	data.Binary = file.binary
	available := document.Available(fileType, file.size, file.binary)
	data.TooLarge = available.TooLarge
	data.PreviewDisabled = available.PreviewDisabled
	data.HighlightDisabled = available.HighlightDisabled
	data.SearchExcluded = available.SearchExcluded
	if file.tooLarge || file.binary {
		return data, nil
	}
	data.Source = string(file.source)
	if file.size > document.PreviewLimit || at != "" {
		return data, nil
	}
	data.Content, err = family.Preview(file.source, document.Context{Path: selected, Project: project.ID})
	if err != nil {
		data.PreviewError = err.Error()
	}
	return data, nil
}

func (d *Documents) projectWorkspace(id string) (Workspace, error) {
	return ResolveProject(d.config.Roots.List(), id)
}

func (d *Documents) makeTree(entries []files.Entry, selected string) []contract.TreeNode {
	nodes := make([]contract.TreeNode, 0, len(entries))
	for _, entry := range entries {
		node := contract.TreeNode{Name: entry.Name, Path: entry.Path, IsDir: entry.IsDir, Unread: entry.Unread, Selected: entry.Path == selected}
		node.Children = d.makeTree(entry.Children, selected)
		if !entry.IsDir {
			node.FileType = d.config.Types.Lookup(entry.Path).Type().ID
		}
		node.Open = entry.IsDir && (selected == entry.Path || strings.HasPrefix(selected, entry.Path+"/"))
		nodes = append(nodes, node)
	}
	return nodes
}

func fileTypeContract(fileType document.Type) contract.FileType {
	return contract.FileType{
		ID:           fileType.ID,
		Label:        fileType.Label,
		Extensions:   fileType.Extensions,
		Filenames:    fileType.Filenames,
		Language:     fileType.Language,
		PreviewKind:  contract.PreviewKind(fileType.PreviewKind),
		PreviewLabel: fileType.PreviewLabel,
		DefaultMode:  contract.DefaultDocumentMode(fileType.DefaultMode),
		Formattable:  fileType.Formattable,
	}
}
