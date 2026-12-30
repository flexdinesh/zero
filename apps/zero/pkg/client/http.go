package client

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
)

// maxResponse bounds a JSON answer; search documents are the largest.
const maxResponse = 512 << 20

// HTTP is the HTTP transport: TCP to a CLI server (NewTCP), a Unix socket to
// the daemon (NewUnix), or any connection.Endpoint (NewEndpoint), such as TLS
// to a remote server or a command's standard input and output.
type HTTP struct {
	base   string
	http   *http.Client
	daemon bool
}

var _ Client = (*HTTP)(nil)

// NewTCP returns a client for the CLI server at base, such as
// "http://127.0.0.1:7971". Daemon calls return ErrNoDaemon.
func NewTCP(base string) *HTTP {
	return &HTTP{base: strings.TrimSuffix(base, "/"), http: newHTTPClient(&http.Transport{Proxy: nil})}
}

// NewUnix returns a client for the daemon at socket, sending Host
// "localhost" as the daemon's web routes require.
func NewUnix(socket string) *HTTP {
	endpoint := connection.Unix{Socket: socket}
	return &HTTP{base: endpoint.BaseURL(), http: newHTTPClient(endpoint.RoundTripper()), daemon: true}
}

// NewEndpoint returns a client for the server at endpoint, such as a remote
// server or a sandbox. Only the daemon's own socket reaches its control API:
// daemon calls return ErrNoDaemon.
func NewEndpoint(endpoint connection.Endpoint) *HTTP {
	return &HTTP{base: endpoint.BaseURL(), http: newHTTPClient(endpoint.RoundTripper())}
}

func newHTTPClient(transport http.RoundTripper) *http.Client {
	return &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func (c *HTTP) Projects(ctx context.Context) (contract.ProjectsResponse, error) {
	var response contract.ProjectsResponse
	return response, c.getJSON(ctx, "/api/projects", nil, &response)
}

func (c *HTTP) Directories(ctx context.Context, path string) (contract.DirectoriesResponse, error) {
	var response contract.DirectoriesResponse
	return response, c.getJSON(ctx, "/api/directories", url.Values{"path": {path}}, &response)
}

func (c *HTTP) OpenRoot(ctx context.Context, path string) (contract.OpenedRoot, error) {
	var opened contract.OpenedRoot
	body, err := json.Marshal(contract.RootRequest{Path: path})
	if err != nil {
		return opened, err
	}
	response, err := c.do(ctx, http.MethodPost, "/api/roots", nil, body)
	if err != nil {
		return opened, err
	}
	defer func() { _ = response.Body.Close() }()
	return opened, answer(response, &opened)
}

func (c *HTTP) RemoveRoot(ctx context.Context, root string) (contract.RemovedRoot, error) {
	var removed contract.RemovedRoot
	response, err := c.do(ctx, http.MethodDelete, "/api/roots", url.Values{"path": {root}}, nil)
	if err != nil {
		return removed, err
	}
	defer func() { _ = response.Body.Close() }()
	return removed, answer(response, &removed)
}

func (c *HTTP) Tree(ctx context.Context, request contract.TreeRequest) (contract.TreeData, error) {
	query := url.Values{"project": {request.Project}}
	if request.Path != "" {
		query.Set("path", request.Path)
	}
	if request.All {
		query.Set("all", "1")
	}
	response, err := c.do(ctx, http.MethodGet, "/api/tree", query, nil)
	if err != nil {
		return contract.TreeData{}, err
	}
	defer func() { _ = response.Body.Close() }()
	// A tree answers at any status and carries its own error.
	var tree contract.TreeData
	if err := decode(response.Body, &tree); err != nil {
		return contract.TreeData{}, fmt.Errorf("zero: tree answer (%s): %w", response.Status, err)
	}
	if response.StatusCode != http.StatusOK {
		return tree, &Error{Kind: contract.KindForStatus(response.StatusCode), Code: tree.ErrorCode, Message: tree.Error}
	}
	return tree, nil
}

func (c *HTTP) Page(ctx context.Context, request contract.PageRequest) (contract.PageData, error) {
	query := url.Values{"project": {request.Project}}
	if request.Required || request.Path != "" {
		query.Set("path", request.Path)
	}
	if request.At != "" {
		query.Set("at", request.At)
	}
	response, err := c.do(ctx, http.MethodGet, "/api/page", query, nil)
	if err != nil {
		return contract.PageData{}, err
	}
	defer func() { _ = response.Body.Close() }()
	// A page answers at any status and carries its own error.
	var page contract.PageData
	if err := decode(response.Body, &page); err != nil {
		return contract.PageData{}, fmt.Errorf("zero: page answer (%s): %w", response.Status, err)
	}
	if response.StatusCode != http.StatusOK {
		return page, &Error{Kind: contract.KindForStatus(response.StatusCode), Message: page.Error}
	}
	return page, nil
}

func (c *HTTP) Format(ctx context.Context, request contract.FormatRequest) (contract.FormatResult, error) {
	query := url.Values{"project": {request.Project}, "path": {request.Path}}
	if request.At != "" {
		query.Set("at", request.At)
	}
	var response contract.FormatResult
	return response, c.getJSON(ctx, "/api/format", query, &response)
}

func (c *HTTP) SearchDocuments(ctx context.Context, project string) (contract.SearchDocumentsResponse, error) {
	var response contract.SearchDocumentsResponse
	return response, c.getJSON(ctx, "/api/search-documents", url.Values{"project": {project}}, &response)
}

func (c *HTTP) Save(ctx context.Context, request contract.SaveDocument) (contract.DocumentSaved, error) {
	var saved contract.DocumentSaved
	return saved, c.postJSON(ctx, "/api/save", request, &saved)
}

func (c *HTTP) BufferDiff(ctx context.Context, request contract.BufferDiffRequest) (contract.DiffResponse, error) {
	var diff contract.DiffResponse
	return diff, c.postJSON(ctx, "/api/buffer-diff", request, &diff)
}

func (c *HTTP) Image(ctx context.Context, request contract.ImageRequest) (contract.Image, error) {
	query := url.Values{"project": {request.Project}, "path": {request.Path}}
	if request.At != "" {
		query.Set("at", request.At)
	}
	response, err := c.do(ctx, http.MethodGet, "/api/image", query, nil)
	if err != nil {
		return contract.Image{}, err
	}
	defer func() { _ = response.Body.Close() }()
	// Image failures are plain text; every not-found image is unavailable.
	switch {
	case response.StatusCode == http.StatusNotFound:
		return contract.Image{}, &Error{Kind: contract.KindNotFound, Message: contract.ImageUnavailableMessage}
	case response.StatusCode != http.StatusOK:
		text, _ := io.ReadAll(io.LimitReader(response.Body, 4<<10))
		return contract.Image{}, &Error{Kind: contract.KindForStatus(response.StatusCode), Message: strings.TrimSpace(string(text))}
	}
	tooLarge := &Error{Kind: contract.KindTooLarge, Message: contract.ImageTooLargeMessage}
	if response.ContentLength > contract.MaxImageBytes {
		return contract.Image{}, tooLarge
	}
	content, err := io.ReadAll(io.LimitReader(response.Body, contract.MaxImageBytes+1))
	if err != nil {
		return contract.Image{}, err
	}
	if len(content) > contract.MaxImageBytes {
		return contract.Image{}, tooLarge
	}
	return contract.Image{MediaType: response.Header.Get("Content-Type"), Content: content}, nil
}

func (c *HTTP) Events(ctx context.Context, request contract.EventsRequest) (*Stream[contract.Event], error) {
	query := url.Values{"project": {request.Project}}
	if request.Lease != "" {
		query.Set("lease", request.Lease)
	}
	return openStream(c, ctx, "/api/events", query, projectEvent)
}

func (c *HTTP) Changes(ctx context.Context, project string) (contract.ChangesResponse, error) {
	var response contract.ChangesResponse
	return response, c.getJSON(ctx, "/api/changes", url.Values{"project": {project}}, &response)
}

func (c *HTTP) Stage(ctx context.Context, request contract.StageRequest) (contract.ChangesResponse, error) {
	var changes contract.ChangesResponse
	return changes, c.postJSON(ctx, "/api/stage", request, &changes)
}

func (c *HTTP) CommitState(ctx context.Context, project string) (contract.CommitState, error) {
	var state contract.CommitState
	return state, c.getJSON(ctx, "/api/commit", url.Values{"project": {project}}, &state)
}

func (c *HTTP) Commit(ctx context.Context, request contract.CommitRequest) (contract.CommitState, error) {
	var state contract.CommitState
	return state, c.postJSON(ctx, "/api/commit", request, &state)
}

func (c *HTTP) CancelCommit(ctx context.Context, project string) (contract.CommitState, error) {
	response, err := c.do(ctx, http.MethodDelete, "/api/commit", url.Values{"project": {project}}, nil)
	if err != nil {
		return contract.CommitState{}, err
	}
	defer func() { _ = response.Body.Close() }()
	var state contract.CommitState
	return state, answer(response, &state)
}

func (c *HTTP) UndoCommit(ctx context.Context, request contract.UndoCommitRequest) (contract.CommitState, error) {
	var state contract.CommitState
	return state, c.postJSON(ctx, "/api/undo-commit", request, &state)
}

func (c *HTTP) Diff(ctx context.Context, request contract.DiffRequest) (contract.DiffResponse, error) {
	query := url.Values{"project": {request.Project}, "path": {request.Path}}
	setNonEmpty(query, "oldPath", request.OldPath)
	switch request.Kind {
	case contract.DiffCommit:
		query.Set("commit", request.Commit)
	case contract.DiffBranch:
		query.Set("branch", "1")
	case contract.DiffRange:
		query.Set("from", request.From)
		query.Set("to", request.To)
	}
	// Branch parameters go whatever the kind, so the server rejects them
	// where they do not apply.
	setNonEmpty(query, "base", request.Base)
	setNonEmpty(query, "head", request.Head)
	setFlag(query, "uncommitted", request.Uncommitted)
	setFlag(query, "ignoreWhitespace", request.IgnoreWhitespace)
	var response contract.DiffResponse
	return response, c.getJSON(ctx, "/api/diff", query, &response)
}

func (c *HTTP) Commits(ctx context.Context, request contract.CommitsRequest) (contract.CommitsResponse, error) {
	query := url.Values{"project": {request.Project}}
	setNonEmpty(query, "range", string(request.Range))
	if request.Skip != 0 {
		query.Set("skip", strconv.Itoa(request.Skip))
	}
	if request.Limit != 0 {
		query.Set("limit", strconv.Itoa(request.Limit))
	}
	setNonEmpty(query, "head", request.Head)
	setNonEmpty(query, "base", request.Base)
	setNonEmpty(query, "q", request.Query)
	setNonEmpty(query, "path", request.Path)
	var response contract.CommitsResponse
	return response, c.getJSON(ctx, "/api/commits", query, &response)
}

func (c *HTTP) CommitFiles(ctx context.Context, project, commit string) (contract.CommitFilesResponse, error) {
	var response contract.CommitFilesResponse
	return response, c.getJSON(ctx, "/api/commit-files", url.Values{"project": {project}, "commit": {commit}}, &response)
}

func (c *HTTP) BranchFiles(ctx context.Context, request contract.BranchFilesRequest) (contract.BranchFilesResponse, error) {
	query := url.Values{"project": {request.Project}}
	setNonEmpty(query, "base", request.Base)
	setNonEmpty(query, "head", request.Head)
	setFlag(query, "uncommitted", request.Uncommitted)
	var response contract.BranchFilesResponse
	return response, c.getJSON(ctx, "/api/branch-files", query, &response)
}

func (c *HTTP) RangeFiles(ctx context.Context, project, from, to string) (contract.RangeFilesResponse, error) {
	var response contract.RangeFilesResponse
	return response, c.getJSON(ctx, "/api/range-files", url.Values{"project": {project}, "from": {from}, "to": {to}}, &response)
}

func (c *HTTP) Refs(ctx context.Context, project string) (contract.RefsResponse, error) {
	var response contract.RefsResponse
	return response, c.getJSON(ctx, "/api/refs", url.Values{"project": {project}}, &response)
}

func (c *HTTP) BranchStack(ctx context.Context, project, base string) (contract.StackResponse, error) {
	query := url.Values{"project": {project}}
	setNonEmpty(query, "base", base)
	var response contract.StackResponse
	return response, c.getJSON(ctx, "/api/branch-stack", query, &response)
}

func (c *HTTP) CompareStats(ctx context.Context, request contract.CompareStatsRequest) (contract.CompareStatsResponse, error) {
	query := url.Values{"project": {request.Project}, "compare": {string(request.Compare)}}
	setNonEmpty(query, "base", request.Base)
	setNonEmpty(query, "head", request.Head)
	setFlag(query, "uncommitted", request.Uncommitted)
	setNonEmpty(query, "commit", request.Commit)
	setNonEmpty(query, "from", request.From)
	setNonEmpty(query, "to", request.To)
	var response contract.CompareStatsResponse
	return response, c.getJSON(ctx, "/api/compare-stats", query, &response)
}

func (c *HTTP) Blame(ctx context.Context, request contract.BlameRequest) (contract.BlameResponse, error) {
	query := url.Values{"project": {request.Project}, "path": {request.Path}}
	setNonEmpty(query, "at", request.At)
	var response contract.BlameResponse
	return response, c.getJSON(ctx, "/api/blame", query, &response)
}

func (c *HTTP) NavigationStatus(ctx context.Context, request contract.NavigationStatusRequest) (contract.NavigationStatus, error) {
	query := url.Values{"project": {request.Project}, "path": {request.Path}}
	setFlag(query, "refresh", request.Refresh)
	var response contract.NavigationStatus
	return response, c.getJSONWith(ctx, "/api/navigation-status", query, languageServers(request.LanguageServers), &response)
}

func (c *HTTP) Definition(ctx context.Context, request contract.NavigationRequest) (contract.NavigationResult, error) {
	return c.navigate(ctx, "/api/definition", request)
}

func (c *HTTP) References(ctx context.Context, request contract.NavigationRequest) (contract.NavigationResult, error) {
	return c.navigate(ctx, "/api/references", request)
}

func (c *HTTP) navigate(ctx context.Context, path string, request contract.NavigationRequest) (contract.NavigationResult, error) {
	query := url.Values{
		"project": {request.Project},
		"path":    {request.Path},
		"line":    {strconv.Itoa(request.Line)},
		"column":  {strconv.Itoa(request.Column)},
	}
	var response contract.NavigationResult
	return response, c.getJSONWith(ctx, path, query, languageServers(request.LanguageServers), &response)
}

// languageServers is the header that authorizes language servers, or none.
func languageServers(on bool) http.Header {
	if !on {
		return nil
	}
	return http.Header{contract.LanguageServersHeader: {"on"}}
}

func (c *HTTP) Metrics(ctx context.Context) (contract.ProcessMetrics, error) {
	var response contract.ProcessMetrics
	return response, c.getJSON(ctx, "/api/metrics", nil, &response)
}

func (c *HTTP) Diagnostics(ctx context.Context) (contract.Diagnostics, error) {
	var response contract.Diagnostics
	return response, c.getJSON(ctx, "/api/diagnostics", nil, &response)
}

func (c *HTTP) Walkthroughs(ctx context.Context, project string) ([]contract.WalkthroughSummary, error) {
	var summaries []contract.WalkthroughSummary
	return summaries, c.getJSON(ctx, "/api/walkthroughs", url.Values{"project": {project}}, &summaries)
}

func (c *HTTP) Walkthrough(ctx context.Context, project, id string) (contract.Walkthrough, error) {
	var walkthrough contract.Walkthrough
	return walkthrough, c.getJSON(ctx, "/api/walkthrough", url.Values{"project": {project}, "id": {id}}, &walkthrough)
}

func (c *HTTP) PublishWalkthrough(ctx context.Context, draft contract.WalkthroughDraft) (contract.WalkthroughPublished, error) {
	var published contract.WalkthroughPublished
	body, err := json.Marshal(draft)
	if err != nil {
		return published, err
	}
	response, err := c.do(ctx, http.MethodPost, "/api/walkthroughs", nil, body)
	if err != nil {
		return published, err
	}
	defer func() { _ = response.Body.Close() }()
	return published, answer(response, &published)
}

func (c *HTTP) DeleteWalkthrough(ctx context.Context, project, id string) error {
	response, err := c.do(ctx, http.MethodDelete, "/api/walkthroughs", url.Values{"project": {project}, "id": {id}}, nil)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusNoContent {
		return failure(response)
	}
	return nil
}

func (c *HTTP) WalkthroughSchema(ctx context.Context) ([]byte, error) {
	response, err := c.do(ctx, http.MethodGet, "/api/walkthrough-schema", nil, nil)
	if err != nil {
		return nil, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return nil, failure(response)
	}
	return io.ReadAll(io.LimitReader(response.Body, maxResponse))
}

func (c *HTTP) Feedback(ctx context.Context, request contract.FeedbackRequest) (contract.Feedback, error) {
	query := url.Values{"project": {request.Project}}
	setNonEmpty(query, "id", request.ID)
	if compare := request.Compare; compare != nil {
		query.Set("compare", string(compare.Kind))
		setNonEmpty(query, "base", compare.Base)
		setNonEmpty(query, "head", compare.Head)
		setFlag(query, "uncommitted", compare.Uncommitted)
		setNonEmpty(query, "commit", compare.Commit)
		setNonEmpty(query, "from", compare.From)
		setNonEmpty(query, "to", compare.To)
	}
	var response contract.Feedback
	return response, c.getJSON(ctx, "/api/feedback", query, &response)
}

func (c *HTTP) FeedbackList(ctx context.Context, request contract.FeedbackListRequest) ([]contract.FeedbackSummary, error) {
	var summaries []contract.FeedbackSummary
	return summaries, c.getJSON(ctx, "/api/feedback-list", url.Values{"project": {request.Project}}, &summaries)
}

func (c *HTTP) CreateFeedbackThread(ctx context.Context, draft contract.FeedbackThreadDraft) (contract.FeedbackThread, error) {
	var thread contract.FeedbackThread
	return thread, c.postJSON(ctx, "/api/feedback-threads", draft, &thread)
}

func (c *HTTP) PostFeedbackMessage(ctx context.Context, draft contract.FeedbackMessageDraft) (contract.FeedbackThread, error) {
	var thread contract.FeedbackThread
	return thread, c.postJSON(ctx, "/api/feedback-messages", draft, &thread)
}

func (c *HTTP) DeleteFeedbackThread(ctx context.Context, request contract.FeedbackDeleteRequest) error {
	query := url.Values{"project": {request.Project}, "id": {request.ID}, "thread": {strconv.Itoa(request.Thread)}}
	return c.deleteNoContent(ctx, "/api/feedback-threads", query)
}

func (c *HTTP) DeleteFeedback(ctx context.Context, request contract.FeedbackDeleteRequest) error {
	return c.deleteNoContent(ctx, "/api/feedback", url.Values{"project": {request.Project}, "id": {request.ID}})
}

func (c *HTTP) UploadFeedbackAttachment(ctx context.Context, project string, png []byte) (contract.FeedbackUpload, error) {
	var upload contract.FeedbackUpload
	response, err := c.doWith(ctx, http.MethodPost, "/api/feedback-attachments", url.Values{"project": {project}}, http.Header{"Content-Type": {"image/png"}}, png)
	if err != nil {
		return upload, err
	}
	defer func() { _ = response.Body.Close() }()
	return upload, answer(response, &upload)
}

func (c *HTTP) FeedbackAttachment(ctx context.Context, request contract.FeedbackAttachmentRequest) (contract.Image, error) {
	query := url.Values{"project": {request.Project}, "id": {request.ID}, "attachment": {request.Attachment}}
	response, err := c.do(ctx, http.MethodGet, "/api/feedback-attachment", query, nil)
	if err != nil {
		return contract.Image{}, err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return contract.Image{}, failure(response)
	}
	content, err := io.ReadAll(io.LimitReader(response.Body, contract.MaxFeedbackAttachmentBytes+1))
	if err != nil {
		return contract.Image{}, err
	}
	return contract.Image{MediaType: response.Header.Get("Content-Type"), Content: content}, nil
}

// postJSON posts body as JSON and decodes a JSON answer into result.
func (c *HTTP) postJSON(ctx context.Context, path string, body, result any) error {
	encoded, err := json.Marshal(body)
	if err != nil {
		return err
	}
	response, err := c.do(ctx, http.MethodPost, path, nil, encoded)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	return answer(response, result)
}

// deleteNoContent sends a DELETE that answers 204.
func (c *HTTP) deleteNoContent(ctx context.Context, path string, query url.Values) error {
	response, err := c.do(ctx, http.MethodDelete, path, query, nil)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusNoContent {
		return failure(response)
	}
	return nil
}

// setNonEmpty sets a query parameter the server reads as absent when empty.
func setNonEmpty(query url.Values, name, value string) {
	if value != "" {
		query.Set(name, value)
	}
}

// setFlag sets a parameter whose only value is 1.
func setFlag(query url.Values, name string, on bool) {
	if on {
		query.Set(name, "1")
	}
}

func (c *HTTP) DaemonStatus(ctx context.Context) (contract.DaemonStatus, error) {
	var status contract.DaemonStatus
	if !c.daemon {
		return status, ErrNoDaemon
	}
	return status, c.getJSON(ctx, "/_daemon/status", nil, &status)
}

func (c *HTTP) DaemonRoots(ctx context.Context) (contract.DaemonRoots, error) {
	var roots contract.DaemonRoots
	if !c.daemon {
		return roots, ErrNoDaemon
	}
	return roots, c.getJSON(ctx, "/_daemon/roots", nil, &roots)
}

func (c *HTTP) DaemonOpen(ctx context.Context, path string) (contract.DaemonOpenResult, error) {
	var result contract.DaemonOpenResult
	if !c.daemon {
		return result, ErrNoDaemon
	}
	body, err := json.Marshal(contract.DaemonOpenRequest{Path: path})
	if err != nil {
		return result, err
	}
	response, err := c.do(ctx, http.MethodPost, "/_daemon/open", nil, body)
	if err != nil {
		return result, err
	}
	defer func() { _ = response.Body.Close() }()
	return result, answer(response, &result)
}

func (c *HTTP) DaemonEvents(ctx context.Context) (*Stream[contract.DaemonEvent], error) {
	if !c.daemon {
		return nil, ErrNoDaemon
	}
	return openStream(c, ctx, "/_daemon/events", nil, daemonEvent)
}

// do sends a request; a JSON body is sent as application/json.
func (c *HTTP) do(ctx context.Context, method, path string, query url.Values, body []byte) (*http.Response, error) {
	return c.doWith(ctx, method, path, query, nil, body)
}

// doWith is do with extra request headers. A body is JSON unless header
// names its Content-Type.
func (c *HTTP) doWith(ctx context.Context, method, path string, query url.Values, header http.Header, body []byte) (*http.Response, error) {
	target := c.base + path
	if len(query) > 0 {
		target += "?" + query.Encode()
	}
	var reader io.Reader
	if body != nil {
		reader = bytes.NewReader(body)
	}
	request, err := http.NewRequestWithContext(ctx, method, target, reader)
	if err != nil {
		return nil, err
	}
	for name, values := range header {
		for _, value := range values {
			request.Header.Add(name, value)
		}
	}
	request.Header.Set("Accept", "application/json")
	if body != nil && request.Header.Get("Content-Type") == "" {
		request.Header.Set("Content-Type", "application/json")
	}
	return c.http.Do(request)
}

func (c *HTTP) getJSON(ctx context.Context, path string, query url.Values, result any) error {
	return c.getJSONWith(ctx, path, query, nil, result)
}

func (c *HTTP) getJSONWith(ctx context.Context, path string, query url.Values, header http.Header, result any) error {
	response, err := c.doWith(ctx, http.MethodGet, path, query, header, nil)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	return answer(response, result)
}

// answer decodes a 2xx body into result, or the error body into an *Error.
func answer(response *http.Response, result any) error {
	if response.StatusCode >= 200 && response.StatusCode < 300 {
		return decode(response.Body, result)
	}
	return failure(response)
}

func failure(response *http.Response) error {
	var body contract.ErrorResponse
	if err := decode(response.Body, &body); err != nil || body.Error == "" {
		return fmt.Errorf("zero: %s answered %s without an error body", response.Request.URL.Path, response.Status)
	}
	return &Error{Kind: contract.KindForStatus(response.StatusCode), Code: body.Code, Message: body.Error}
}

func decode(body io.Reader, result any) error {
	return json.NewDecoder(io.LimitReader(body, maxResponse)).Decode(result)
}

// openStream opens a server-sent event stream; parse turns each named event
// into T and skips names it does not know.
func openStream[T any](c *HTTP, ctx context.Context, path string, query url.Values, parse func(name string, data []byte) (T, bool, error)) (*Stream[T], error) {
	ctx, cancel := context.WithCancel(ctx)
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+path+encodeQuery(query), nil)
	if err != nil {
		cancel()
		return nil, err
	}
	request.Header.Set("Accept", "text/event-stream")
	response, err := c.http.Do(request)
	if err != nil {
		cancel()
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		defer cancel()
		defer func() { _ = response.Body.Close() }()
		return nil, failure(response)
	}
	reader := bufio.NewReader(response.Body)
	next := func() (T, error) {
		var zero T
		for {
			name, data, err := readEvent(reader)
			if err != nil {
				if ctx.Err() != nil {
					return zero, ctx.Err()
				}
				return zero, err
			}
			event, ok, err := parse(name, data)
			if err != nil {
				return zero, err
			}
			if ok {
				return event, nil
			}
		}
	}
	return &Stream[T]{next: next, close: func() { cancel(); _ = response.Body.Close() }}, nil
}

func encodeQuery(query url.Values) string {
	if len(query) == 0 {
		return ""
	}
	return "?" + query.Encode()
}

// readEvent reads one server-sent event, skipping comments; a stream that
// ends between events is io.EOF.
func readEvent(reader *bufio.Reader) (string, []byte, error) {
	var name string
	var data []byte
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			if errors.Is(err, io.EOF) {
				return "", nil, io.EOF
			}
			return "", nil, err
		}
		line = strings.TrimSuffix(strings.TrimSuffix(line, "\n"), "\r")
		switch {
		case line == "":
			if name != "" || data != nil {
				return name, data, nil
			}
		case strings.HasPrefix(line, ":"):
		case strings.HasPrefix(line, "event:"):
			name = strings.TrimPrefix(strings.TrimPrefix(line, "event:"), " ")
		case strings.HasPrefix(line, "data:"):
			if data != nil {
				data = append(data, '\n')
			}
			data = append(data, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " ")...)
		}
	}
}

func projectEvent(name string, data []byte) (contract.Event, bool, error) {
	event := contract.Event{Name: name}
	var target any
	switch name {
	case contract.EventStatus:
		event.Status = &contract.StatusEvent{}
		target = event.Status
	case contract.EventChange:
		event.Change = &contract.ChangeEvent{}
		target = event.Change
	case contract.EventHead:
		event.Head = &contract.HeadEvent{}
		target = event.Head
	case contract.EventWalkthrough:
		event.Walkthrough = &contract.WalkthroughEvent{}
		target = event.Walkthrough
	case contract.EventFeedback:
		event.Feedback = &contract.FeedbackEvent{}
		target = event.Feedback
	default:
		return contract.Event{}, false, nil
	}
	if err := json.Unmarshal(data, target); err != nil {
		return contract.Event{}, false, fmt.Errorf("zero: %s event: %w", name, err)
	}
	return event, true, nil
}

func daemonEvent(name string, data []byte) (contract.DaemonEvent, bool, error) {
	event := contract.DaemonEvent{Name: name}
	var target any
	switch name {
	case contract.DaemonEventStatus:
		event.Status = &contract.DaemonStatusEvent{}
		target = event.Status
	case contract.DaemonEventWalkthrough:
		event.Walkthrough = &contract.WalkthroughEvent{}
		target = event.Walkthrough
	case contract.DaemonEventFeedback:
		event.Feedback = &contract.FeedbackEvent{}
		target = event.Feedback
	default:
		return contract.DaemonEvent{}, false, nil
	}
	if err := json.Unmarshal(data, target); err != nil {
		return contract.DaemonEvent{}, false, fmt.Errorf("zero: %s event: %w", name, err)
	}
	return event, true, nil
}
