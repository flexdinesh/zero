package web

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/flexdinesh/zero/pkg/contract"
)

func post(t *testing.T, app *App, target, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, target, strings.NewReader(body))
	req.Host = "127.0.0.1:7971"
	req.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	response := httptest.NewRecorder()
	app.ServeHTTP(response, req)
	return response
}

func encodeJSON(t *testing.T, value any) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

// editRoot is a served root's canonical path, which names its project.
func editRoot(t *testing.T) string {
	t.Helper()
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return root
}

func revisionOf(content string) string {
	sum := sha256.Sum256([]byte(content))
	return hex.EncodeToString(sum[:])
}

// POST /api/save writes while the base is current and answers 409 with
// the conflict's code when it is not (decision 0196).
func TestSaveAnswersSavedOrConflict(t *testing.T) {
	root := editRoot(t)
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app := newTestApp(t, root)

	_, page := requestPageData(t, app, "/api/page?project=.&path=a.md")
	if !page.Editable || page.EditBlocked != "" || page.Revision != revisionOf("# A\n") {
		t.Fatalf("page = editable %v, blocked %q, revision %q", page.Editable, page.EditBlocked, page.Revision)
	}
	response := post(t, app, "/api/save", encodeJSON(t, contract.SaveDocument{Project: root, Path: "a.md", BaseRevision: page.Revision, Content: "# B\n"}), nil)
	var saved contract.DocumentSaved
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &saved) != nil || saved.Revision != revisionOf("# B\n") || saved.Size != 4 {
		t.Fatalf("save = %d %s", response.Code, response.Body.String())
	}
	if content, _ := os.ReadFile(filepath.Join(root, "a.md")); string(content) != "# B\n" {
		t.Errorf("a.md = %q", content)
	}

	response = post(t, app, "/api/save", encodeJSON(t, contract.SaveDocument{Project: root, Path: "a.md", BaseRevision: page.Revision, Content: "# C\n"}), nil)
	if body := decodeError(t, response); response.Code != http.StatusConflict || body.Code != contract.CodeFileChanged || body.Error == "" {
		t.Errorf("stale save = %d %s; want 409 %s", response.Code, response.Body.String(), contract.CodeFileChanged)
	}
	if err := os.Remove(filepath.Join(root, "a.md")); err != nil {
		t.Fatal(err)
	}
	response = post(t, app, "/api/save", encodeJSON(t, contract.SaveDocument{Project: root, Path: "a.md", BaseRevision: saved.Revision, Content: "# C\n"}), nil)
	if body := decodeError(t, response); response.Code != http.StatusConflict || body.Code != contract.CodeFileDeleted {
		t.Errorf("save of a deleted file = %d %s; want 409 %s", response.Code, response.Body.String(), contract.CodeFileDeleted)
	}
}

func TestSaveOnAnUnauthenticatedServerIsReadOnly(t *testing.T) {
	root := editRoot(t)
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app, err := New(Config{Roots: testRoots(t, root), Depth: 5, Unauthenticated: true})
	if err != nil {
		t.Fatal(err)
	}
	_, page := requestPageData(t, app, "/api/page?project=.&path=a.md")
	if page.Editable || page.EditBlocked != contract.EditUnauthenticated {
		t.Errorf("page = editable %v, blocked %q; want unauthenticated", page.Editable, page.EditBlocked)
	}
	response := post(t, app, "/api/save", encodeJSON(t, contract.SaveDocument{Project: root, Path: "a.md", BaseRevision: revisionOf("# A\n"), Content: "# B\n"}), nil)
	if body := decodeError(t, response); response.Code != http.StatusForbidden || body.Code != contract.CodeReadOnly {
		t.Errorf("save = %d %s; want 403 %s", response.Code, response.Body.String(), contract.CodeReadOnly)
	}
}

func TestBufferDiffAnswersADiff(t *testing.T) {
	root := editRoot(t)
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app := newTestApp(t, root)
	response := post(t, app, "/api/buffer-diff", encodeJSON(t, contract.BufferDiffRequest{Project: root, Path: "a.md", Content: "# A\nmore\n"}), nil)
	var diff contract.DiffResponse
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &diff) != nil || diff.Status != contract.ChangeModified || diff.LineDiff == nil || diff.LineDiff.Additions != 1 {
		t.Errorf("buffer diff = %d %s", response.Code, response.Body.String())
	}
	if content, _ := os.ReadFile(filepath.Join(root, "a.md")); string(content) != "# A\n" {
		t.Errorf("a.md = %q; want unchanged", content)
	}
}

func TestEditRequestsGuardAgainstOtherSitesAndBadBodies(t *testing.T) {
	root := editRoot(t)
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app := newTestApp(t, root)
	valid := map[string]string{
		"/api/save":        encodeJSON(t, contract.SaveDocument{Project: root, Path: "a.md", BaseRevision: revisionOf("# A\n"), Content: "# A\n"}),
		"/api/buffer-diff": encodeJSON(t, contract.BufferDiffRequest{Project: root, Path: "a.md", Content: "# A\n"}),
	}
	for target, body := range valid {
		for _, test := range []struct {
			name    string
			body    string
			headers map[string]string
			status  int
			code    string
		}{
			{"text/plain", body, map[string]string{"Content-Type": "text/plain"}, http.StatusUnsupportedMediaType, contract.CodeUnsupportedMediaType},
			{"foreign origin", body, map[string]string{"Origin": "https://attacker.example"}, http.StatusForbidden, contract.CodeForeignOrigin},
			{"other port", body, map[string]string{"Origin": "http://127.0.0.1:8080"}, http.StatusForbidden, contract.CodeForeignOrigin},
			{"too large", `{"content":"` + strings.Repeat("a", maxEditRequest) + `"}`, nil, http.StatusRequestEntityTooLarge, ""},
			{"invalid JSON", `{"project":`, nil, http.StatusBadRequest, contract.CodeInvalidRequest},
			{"unknown field", `{"project":"/","path":"a.md","extra":1}`, nil, http.StatusBadRequest, contract.CodeInvalidRequest},
			{"trailing data", `{"project":"/"} {}`, nil, http.StatusBadRequest, contract.CodeInvalidRequest},
		} {
			response := post(t, app, target, test.body, test.headers)
			if response.Code != test.status || decodeError(t, response).Code != test.code {
				t.Errorf("%s %s = %d %s; want %d %s", target, test.name, response.Code, response.Body.String(), test.status, test.code)
			}
		}
		for _, headers := range []map[string]string{nil, {"Origin": "http://127.0.0.1:7971"}, {"Content-Type": "application/json; charset=utf-8"}} {
			if response := post(t, app, target, body, headers); response.Code != http.StatusOK {
				t.Errorf("%s with headers %v = %d %s", target, headers, response.Code, response.Body.String())
			}
		}
	}
	if content, _ := os.ReadFile(filepath.Join(root, "a.md")); string(content) != "# A\n" {
		t.Errorf("a.md = %q; want unchanged", content)
	}
	// Edits are POST only.
	if response := request(t, app, "/api/save"); response.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET /api/save = %d", response.Code)
	}
}
