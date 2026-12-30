package daemon

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"syscall"
	"time"

	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/connection"
	"github.com/flexdinesh/zero/pkg/contract"
)

// ErrNotRunning reports that nothing answers on the socket.
var ErrNotRunning = errors.New("zero daemon is not running")

// ProtocolMismatchError reports a daemon speaking another protocol.
type ProtocolMismatchError struct {
	Daemon, Client        int
	Socket, DaemonVersion string
}

func (e *ProtocolMismatchError) Error() string {
	return fmt.Sprintf("zero daemon %s at %s speaks protocol %d; this zero speaks protocol %d. Stop it with `%s daemon stop`, or use a zero build with protocol %d",
		e.DaemonVersion, e.Socket, e.Daemon, e.Client, buildidentity.Name(), e.Daemon)
}

// ControlError is a daemon's JSON error answer: its HTTP status and the
// {error, code?} body.
type ControlError struct {
	Status        int
	Code, Message string
}

func (e *ControlError) Error() string { return "zero daemon: " + e.Message }

// stopPollInterval paces Stop's wait for the socket to go quiet.
const stopPollInterval = 50 * time.Millisecond

// Client talks HTTP to a daemon over its socket with Host "localhost".
type Client struct {
	socket string
	http   *http.Client
}

// NewClient returns a client for the daemon at socket. It uses no proxy,
// dials within 2 s, does not follow redirects, and refuses a socket whose
// directory another user could have made (connection.CheckSocket).
func NewClient(socket string) *Client {
	transport := &http.Transport{
		Proxy: nil,
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return connection.DialUnix(ctx, socket)
		},
		DisableKeepAlives: true,
	}
	return &Client{socket: socket, http: &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

// Status returns the daemon's status, or ErrNotRunning when nothing answers.
// An answer that is not a zero daemon is an error naming the socket. Status
// never checks the protocol; callers do.
func (c *Client) Status(ctx context.Context) (Status, error) {
	var status Status
	if err := c.call(ctx, http.MethodGet, "status", nil, http.StatusOK, &status); err != nil {
		return Status{}, err
	}
	if status.Protocol <= 0 {
		return Status{}, fmt.Errorf("%s does not answer as a zero daemon", c.socket)
	}
	return status, nil
}

// Roots returns the daemon's served roots.
func (c *Client) Roots(ctx context.Context) ([]string, error) {
	var response rootsResponse
	if err := c.call(ctx, http.MethodGet, "roots", nil, http.StatusOK, &response); err != nil {
		return nil, err
	}
	return response.Roots, nil
}

// AddRoot asks the daemon to serve path, an absolute directory. It returns
// the canonical root and whether it was new.
func (c *Client) AddRoot(ctx context.Context, path string) (string, bool, error) {
	var response addRootResponse
	err := c.call(ctx, http.MethodPost, "roots", addRootRequest{Path: path}, 0, &response)
	if err != nil {
		return "", false, err
	}
	return response.Root, response.Added, nil
}

// Open asks the daemon to serve path, an absolute directory: a path within a
// served root adds nothing; otherwise path becomes a root, replacing the roots
// inside it. The root that serves path is then read-only or editable as
// readOnly says (decision 0196). It returns the root, the replaced roots,
// and the project that shows path.
func (c *Client) Open(ctx context.Context, path string, readOnly bool) (OpenResult, error) {
	var result OpenResult
	if err := c.call(ctx, http.MethodPost, "open", contract.DaemonOpenRequest{Path: path, ReadOnly: readOnly}, 0, &result); err != nil {
		return OpenResult{}, err
	}
	return result, nil
}

// RemoteStatus returns the daemon's TCP listener.
func (c *Client) RemoteStatus(ctx context.Context) (contract.DaemonRemote, error) {
	var remote contract.DaemonRemote
	return remote, c.call(ctx, http.MethodGet, "remote", nil, http.StatusOK, &remote)
}

// RemoteStart asks the daemon to serve over TCP.
func (c *Client) RemoteStart(ctx context.Context, request contract.DaemonRemoteRequest) (contract.DaemonRemote, error) {
	var remote contract.DaemonRemote
	return remote, c.call(ctx, http.MethodPost, "remote", request, http.StatusOK, &remote)
}

// RemoteStop asks the daemon to stop serving over TCP.
func (c *Client) RemoteStop(ctx context.Context) error {
	var remote contract.DaemonRemote
	return c.call(ctx, http.MethodDelete, "remote", nil, http.StatusOK, &remote)
}

// RemoteRotate asks the daemon to replace its identity.
func (c *Client) RemoteRotate(ctx context.Context) (contract.DaemonRemote, error) {
	var remote contract.DaemonRemote
	return remote, c.call(ctx, http.MethodPost, "remote/rotate", nil, http.StatusOK, &remote)
}

// AnnounceWalkthrough asks the daemon to announce project's walkthrough id,
// read from the daemon's store, to its control streams. A *ControlError with
// code walkthroughUnavailable means the daemon's store lacks it;
// projectUnavailable means no served root shows the project.
func (c *Client) AnnounceWalkthrough(ctx context.Context, project, id string, created bool) error {
	var response announceResponse
	return c.call(ctx, http.MethodPost, "walkthroughs", announceRequest{Project: project, ID: id, Created: created}, http.StatusAccepted, &response)
}

// AnnounceFeedback asks the daemon to announce that project's feedback id
// changed, written by author, to its control streams and the repository's
// project streams. A *ControlError with code feedbackUnavailable means the
// daemon's store lacks it; projectUnavailable means no served root shows
// the project.
func (c *Client) AnnounceFeedback(ctx context.Context, project, id string, author contract.FeedbackAuthor) error {
	var response announceResponse
	return c.call(ctx, http.MethodPost, "feedback", contract.DaemonFeedbackRequest{Project: project, ID: id, Author: author}, http.StatusAccepted, &response)
}

// Stop asks the daemon to stop and waits, within ctx, until the socket stops
// answering. A daemon that is not running is already stopped.
func (c *Client) Stop(ctx context.Context) error {
	var response stopResponse
	if err := c.call(ctx, http.MethodPost, "stop", nil, http.StatusAccepted, &response); err != nil {
		if errors.Is(err, ErrNotRunning) {
			return nil
		}
		return err
	}
	ticker := time.NewTicker(stopPollInterval)
	defer ticker.Stop()
	for {
		if _, err := c.Status(ctx); errors.Is(err, ErrNotRunning) {
			return nil
		}
		select {
		case <-ctx.Done():
			return fmt.Errorf("zero daemon at %s did not stop: %w", c.socket, ctx.Err())
		case <-ticker.C:
		}
	}
}

// call sends a control request. want is the success status; 0 accepts 200
// and 201. A JSON error body becomes a *ControlError.
func (c *Client) call(ctx context.Context, method, name string, body any, want int, result any) error {
	var reader io.Reader
	if body != nil {
		content, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(content)
	}
	request, err := http.NewRequestWithContext(ctx, method, "http://localhost"+controlPrefix+name, reader)
	if err != nil {
		return err
	}
	if body != nil {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := c.http.Do(request)
	if err != nil {
		if errors.Is(err, syscall.ENOENT) || errors.Is(err, syscall.ECONNREFUSED) {
			return ErrNotRunning
		}
		return fmt.Errorf("reach zero daemon at %s: %w", c.socket, err)
	}
	defer response.Body.Close()
	content, err := io.ReadAll(io.LimitReader(response.Body, 1<<20))
	if err != nil {
		return fmt.Errorf("read zero daemon response: %w", err)
	}
	ok := response.StatusCode == want || (want == 0 && (response.StatusCode == http.StatusOK || response.StatusCode == http.StatusCreated))
	if !ok {
		var failure errorResponse
		if json.Unmarshal(content, &failure) == nil && failure.Error != "" {
			return &ControlError{Status: response.StatusCode, Code: failure.Code, Message: failure.Error}
		}
		return fmt.Errorf("%s does not answer as a zero daemon (%s %s: %s)", c.socket, method, request.URL.Path, response.Status)
	}
	if err := json.Unmarshal(content, result); err != nil {
		return fmt.Errorf("%s does not answer as a zero daemon: %w", c.socket, err)
	}
	return nil
}
