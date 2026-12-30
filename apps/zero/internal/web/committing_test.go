package web

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/flexdinesh/zero/pkg/contract"
)

// Writes that run git take JSON from this site only (decision 0209).
func TestCommittingWritesGuardAgainstOtherSites(t *testing.T) {
	root := editRoot(t)
	app := newTestApp(t, root)
	for target, body := range map[string]string{
		"/api/stage":       encodeJSON(t, contract.StageRequest{Project: root, All: true, Stage: true}),
		"/api/commit":      encodeJSON(t, contract.CommitRequest{Project: root, Message: "x"}),
		"/api/undo-commit": encodeJSON(t, contract.UndoCommitRequest{Project: root, Hash: "x"}),
	} {
		if response := post(t, app, target, body, map[string]string{"Origin": "https://example.com"}); response.Code != http.StatusForbidden {
			t.Errorf("%s from another site = %d", target, response.Code)
		}
		if response := post(t, app, target, body, map[string]string{"Content-Type": "text/plain"}); response.Code != http.StatusUnsupportedMediaType {
			t.Errorf("%s as text = %d", target, response.Code)
		}
		if response := post(t, app, target, body, nil); response.Code != http.StatusConflict || decodeError(t, response).Code != contract.CodeCommitBlocked {
			t.Errorf("%s in a folder = %d %s", target, response.Code, response.Body.String())
		}
	}
	request := httptest.NewRequest(http.MethodDelete, "/api/commit?project=.", nil)
	request.Host = "127.0.0.1:7971"
	request.Header.Set("Origin", "https://example.com")
	response := httptest.NewRecorder()
	app.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Errorf("DELETE /api/commit from another site = %d", response.Code)
	}
}
