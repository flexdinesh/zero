// Package inprocess is the in-process transport for client.Client: it calls
// the application layer and an optional daemon controller directly. It is a
// separate package so HTTP-only users of pkg/client, such as the desktop app,
// do not link the server and its embedded web app.
package inprocess

import (
	"bytes"
	"context"
	"errors"
	"io"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/daemon"
	"github.com/flexdinesh/zero/pkg/client"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Client calls the application layer directly, with no encoding.
type Client struct {
	app     *app.App
	control *daemon.Controller
}

var _ client.Client = (*Client)(nil)

// New returns a client over application; control, when not nil,
// answers the daemon calls, otherwise they return client.ErrNoDaemon.
func New(application *app.App, control *daemon.Controller) *Client {
	return &Client{app: application, control: control}
}

func (c *Client) Projects(ctx context.Context) (contract.ProjectsResponse, error) {
	if err := ctx.Err(); err != nil {
		return contract.ProjectsResponse{}, err
	}
	// An in-process caller shares the project's host (decision 0187).
	return c.app.Projects.List(app.WithTransport(ctx, app.TransportLocal)), nil
}

func (c *Client) Directories(ctx context.Context, path string) (contract.DirectoriesResponse, error) {
	return call(ctx, func() (contract.DirectoriesResponse, error) { return c.app.Projects.Directories(path) })
}

func (c *Client) OpenRoot(ctx context.Context, path string) (contract.OpenedRoot, error) {
	return call(ctx, func() (contract.OpenedRoot, error) { return c.app.Projects.OpenRoot(path) })
}

func (c *Client) RemoveRoot(ctx context.Context, root string) (contract.RemovedRoot, error) {
	return call(ctx, func() (contract.RemovedRoot, error) { return c.app.Projects.RemoveRoot(root) })
}

func (c *Client) Tree(ctx context.Context, request contract.TreeRequest) (contract.TreeData, error) {
	if err := ctx.Err(); err != nil {
		return contract.TreeData{}, err
	}
	tree, err := c.app.Documents.Tree(request)
	return tree, clientError(err)
}

func (c *Client) Page(ctx context.Context, request contract.PageRequest) (contract.PageData, error) {
	if err := ctx.Err(); err != nil {
		return contract.PageData{}, err
	}
	page, err := c.app.Documents.Page(request)
	return page, clientError(err)
}

func (c *Client) Format(ctx context.Context, request contract.FormatRequest) (contract.FormatResult, error) {
	return call(ctx, func() (contract.FormatResult, error) { return c.app.Documents.Format(request) })
}

func (c *Client) SearchDocuments(ctx context.Context, project string) (contract.SearchDocumentsResponse, error) {
	return call(ctx, func() (contract.SearchDocumentsResponse, error) { return c.app.Documents.SearchDocuments(project) })
}

func (c *Client) Save(ctx context.Context, request contract.SaveDocument) (contract.DocumentSaved, error) {
	return call(ctx, func() (contract.DocumentSaved, error) { return c.app.Documents.Save(request) })
}

func (c *Client) BufferDiff(ctx context.Context, request contract.BufferDiffRequest) (contract.DiffResponse, error) {
	return call(ctx, func() (contract.DiffResponse, error) { return c.app.Documents.BufferDiff(request) })
}

func (c *Client) Image(ctx context.Context, request contract.ImageRequest) (contract.Image, error) {
	return call(ctx, func() (contract.Image, error) { return c.app.Documents.ReadImage(request) })
}

func (c *Client) Events(ctx context.Context, request contract.EventsRequest) (*client.Stream[contract.Event], error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	subscription, err := c.app.Events.Subscribe(request)
	if err != nil {
		return nil, clientError(err)
	}
	ctx, cancel := context.WithCancel(ctx)
	var pending []contract.Event
	next := func() (contract.Event, error) {
		for len(pending) == 0 {
			select {
			case <-ctx.Done():
				return contract.Event{}, ctx.Err()
			case <-subscription.Done():
				return contract.Event{}, io.EOF
			case <-subscription.Ready():
				pending = subscription.Next()
			}
		}
		event := pending[0]
		pending = pending[1:]
		return event, nil
	}
	return client.NewStream(next, func() { cancel(); subscription.Close() }), nil
}

func (c *Client) Changes(ctx context.Context, project string) (contract.ChangesResponse, error) {
	return call(ctx, func() (contract.ChangesResponse, error) { return c.app.SourceControl.Changes(ctx, project) })
}

func (c *Client) Stage(ctx context.Context, request contract.StageRequest) (contract.ChangesResponse, error) {
	return call(ctx, func() (contract.ChangesResponse, error) { return c.app.Committing.Stage(ctx, request) })
}

func (c *Client) CommitState(ctx context.Context, project string) (contract.CommitState, error) {
	return call(ctx, func() (contract.CommitState, error) { return c.app.Committing.State(ctx, project) })
}

func (c *Client) Commit(ctx context.Context, request contract.CommitRequest) (contract.CommitState, error) {
	return call(ctx, func() (contract.CommitState, error) { return c.app.Committing.Commit(ctx, request) })
}

func (c *Client) CancelCommit(ctx context.Context, project string) (contract.CommitState, error) {
	return call(ctx, func() (contract.CommitState, error) { return c.app.Committing.Cancel(ctx, project) })
}

func (c *Client) UndoCommit(ctx context.Context, request contract.UndoCommitRequest) (contract.CommitState, error) {
	return call(ctx, func() (contract.CommitState, error) { return c.app.Committing.Undo(ctx, request) })
}

func (c *Client) Diff(ctx context.Context, request contract.DiffRequest) (contract.DiffResponse, error) {
	return call(ctx, func() (contract.DiffResponse, error) { return c.app.SourceControl.Diff(ctx, request) })
}

func (c *Client) Commits(ctx context.Context, request contract.CommitsRequest) (contract.CommitsResponse, error) {
	return call(ctx, func() (contract.CommitsResponse, error) { return c.app.SourceControl.Commits(ctx, request) })
}

func (c *Client) CommitFiles(ctx context.Context, project, commit string) (contract.CommitFilesResponse, error) {
	return call(ctx, func() (contract.CommitFilesResponse, error) {
		return c.app.SourceControl.CommitFiles(ctx, project, commit)
	})
}

func (c *Client) BranchFiles(ctx context.Context, request contract.BranchFilesRequest) (contract.BranchFilesResponse, error) {
	return call(ctx, func() (contract.BranchFilesResponse, error) { return c.app.SourceControl.BranchFiles(ctx, request) })
}

func (c *Client) RangeFiles(ctx context.Context, project, from, to string) (contract.RangeFilesResponse, error) {
	return call(ctx, func() (contract.RangeFilesResponse, error) {
		return c.app.SourceControl.RangeFiles(ctx, project, from, to)
	})
}

func (c *Client) Refs(ctx context.Context, project string) (contract.RefsResponse, error) {
	return call(ctx, func() (contract.RefsResponse, error) { return c.app.SourceControl.Refs(project) })
}

func (c *Client) BranchStack(ctx context.Context, project, base string) (contract.StackResponse, error) {
	return call(ctx, func() (contract.StackResponse, error) { return c.app.SourceControl.BranchStack(ctx, project, base) })
}

func (c *Client) CompareStats(ctx context.Context, request contract.CompareStatsRequest) (contract.CompareStatsResponse, error) {
	return call(ctx, func() (contract.CompareStatsResponse, error) { return c.app.SourceControl.CompareStats(ctx, request) })
}

func (c *Client) Blame(ctx context.Context, request contract.BlameRequest) (contract.BlameResponse, error) {
	return call(ctx, func() (contract.BlameResponse, error) { return c.app.SourceControl.Blame(ctx, request) })
}

func (c *Client) NavigationStatus(ctx context.Context, request contract.NavigationStatusRequest) (contract.NavigationStatus, error) {
	return call(ctx, func() (contract.NavigationStatus, error) { return c.app.Navigation.Status(request) })
}

func (c *Client) Definition(ctx context.Context, request contract.NavigationRequest) (contract.NavigationResult, error) {
	return call(ctx, func() (contract.NavigationResult, error) { return c.app.Navigation.Definition(ctx, request) })
}

func (c *Client) References(ctx context.Context, request contract.NavigationRequest) (contract.NavigationResult, error) {
	return call(ctx, func() (contract.NavigationResult, error) { return c.app.Navigation.References(ctx, request) })
}

func (c *Client) Metrics(ctx context.Context) (contract.ProcessMetrics, error) {
	return call(ctx, func() (contract.ProcessMetrics, error) { return c.app.Metrics.Sample(), nil })
}

func (c *Client) Diagnostics(ctx context.Context) (contract.Diagnostics, error) {
	return call(ctx, func() (contract.Diagnostics, error) { return c.app.Diagnostics.Report(), nil })
}

func (c *Client) Walkthroughs(ctx context.Context, project string) ([]contract.WalkthroughSummary, error) {
	return call(ctx, func() ([]contract.WalkthroughSummary, error) { return c.app.Walkthroughs.List(project) })
}

func (c *Client) Walkthrough(ctx context.Context, project, id string) (contract.Walkthrough, error) {
	return call(ctx, func() (contract.Walkthrough, error) { return c.app.Walkthroughs.Get(project, id) })
}

func (c *Client) PublishWalkthrough(ctx context.Context, draft contract.WalkthroughDraft) (contract.WalkthroughPublished, error) {
	return call(ctx, func() (contract.WalkthroughPublished, error) { return c.app.Walkthroughs.Publish(ctx, draft) })
}

func (c *Client) DeleteWalkthrough(ctx context.Context, project, id string) error {
	_, err := call(ctx, func() (struct{}, error) { return struct{}{}, c.app.Walkthroughs.Delete(project, id) })
	return err
}

func (c *Client) WalkthroughSchema(ctx context.Context) ([]byte, error) {
	return call(ctx, func() ([]byte, error) { return bytes.Clone(c.app.Walkthroughs.Schema()), nil })
}

func (c *Client) Feedback(ctx context.Context, request contract.FeedbackRequest) (contract.Feedback, error) {
	return call(ctx, func() (contract.Feedback, error) { return c.app.Feedback.Get(ctx, request) })
}

func (c *Client) FeedbackList(ctx context.Context, request contract.FeedbackListRequest) ([]contract.FeedbackSummary, error) {
	return call(ctx, func() ([]contract.FeedbackSummary, error) { return c.app.Feedback.List(request) })
}

func (c *Client) CreateFeedbackThread(ctx context.Context, draft contract.FeedbackThreadDraft) (contract.FeedbackThread, error) {
	// An in-process caller shares the project's host (decision 0176).
	local := app.WithTransport(ctx, app.TransportLocal)
	return call(ctx, func() (contract.FeedbackThread, error) { return c.app.Feedback.CreateThread(local, draft) })
}

func (c *Client) PostFeedbackMessage(ctx context.Context, draft contract.FeedbackMessageDraft) (contract.FeedbackThread, error) {
	return call(ctx, func() (contract.FeedbackThread, error) { return c.app.Feedback.PostMessage(ctx, draft) })
}

func (c *Client) DeleteFeedbackThread(ctx context.Context, request contract.FeedbackDeleteRequest) error {
	_, err := call(ctx, func() (struct{}, error) { return struct{}{}, c.app.Feedback.DeleteThread(request) })
	return err
}

func (c *Client) UploadFeedbackAttachment(ctx context.Context, project string, png []byte) (contract.FeedbackUpload, error) {
	return call(ctx, func() (contract.FeedbackUpload, error) { return c.app.Feedback.UploadAttachment(project, png) })
}

func (c *Client) FeedbackAttachment(ctx context.Context, request contract.FeedbackAttachmentRequest) (contract.Image, error) {
	return call(ctx, func() (contract.Image, error) { return c.app.Feedback.ReadAttachment(request) })
}

func (c *Client) DeleteFeedback(ctx context.Context, request contract.FeedbackDeleteRequest) error {
	_, err := call(ctx, func() (struct{}, error) { return struct{}{}, c.app.Feedback.Delete(request) })
	return err
}

func (c *Client) DaemonStatus(ctx context.Context) (contract.DaemonStatus, error) {
	return daemonCall(ctx, c.control, func() (contract.DaemonStatus, error) { return c.control.Status(), nil })
}

func (c *Client) DaemonRoots(ctx context.Context) (contract.DaemonRoots, error) {
	return daemonCall(ctx, c.control, func() (contract.DaemonRoots, error) { return c.control.Roots(), nil })
}

func (c *Client) DaemonOpen(ctx context.Context, path string) (contract.DaemonOpenResult, error) {
	return daemonCall(ctx, c.control, func() (contract.DaemonOpenResult, error) { return c.control.Open(path, false) })
}

func (c *Client) DaemonEvents(ctx context.Context) (*client.Stream[contract.DaemonEvent], error) {
	if c.control == nil {
		return nil, client.ErrNoDaemon
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	first, events, cancelEvents := c.control.Subscribe()
	ctx, cancel := context.WithCancel(ctx)
	pending := []contract.DaemonEvent{first}
	next := func() (contract.DaemonEvent, error) {
		if len(pending) > 0 {
			event := pending[0]
			pending = pending[1:]
			return event, nil
		}
		select {
		case <-ctx.Done():
			return contract.DaemonEvent{}, ctx.Err()
		case <-c.control.Done():
			return contract.DaemonEvent{}, io.EOF
		case event, ok := <-events:
			if !ok {
				return contract.DaemonEvent{}, io.EOF
			}
			return event, nil
		}
	}
	return client.NewStream(next, func() { cancel(); cancelEvents() }), nil
}

// call runs an operation unless ctx has ended, translating its error.
func call[T any](ctx context.Context, operation func() (T, error)) (T, error) {
	if err := ctx.Err(); err != nil {
		var zero T
		return zero, err
	}
	result, err := operation()
	return result, clientError(err)
}

// daemonCall is call for daemon operations, which need a controller.
func daemonCall[T any](ctx context.Context, control *daemon.Controller, operation func() (T, error)) (T, error) {
	if control == nil {
		var zero T
		return zero, client.ErrNoDaemon
	}
	return call(ctx, operation)
}

// clientError turns an application *Error into a *client.Error.
func clientError(err error) error {
	if err == nil {
		return nil
	}
	var failure *app.Error
	if errors.As(err, &failure) {
		return &client.Error{Kind: failure.Kind, Code: failure.Code, Message: failure.Message}
	}
	return err
}
