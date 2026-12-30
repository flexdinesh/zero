package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/flexdinesh/zero/internal/lsp"
	"github.com/flexdinesh/zero/internal/walkthrough"
	"github.com/flexdinesh/zero/pkg/contract"
)

// viewOnlyApp serves root as `zero browser --host` does beyond loopback.
func viewOnlyApp(t *testing.T, root string, servers *lsp.Manager) *App {
	t.Helper()
	app, err := New(Config{Roots: testRoots(t, root), Depth: 5, Unauthenticated: true, LanguageServers: servers,
		WalkthroughDirectory: filepath.Join(t.TempDir(), "walkthroughs"), FeedbackDirectory: filepath.Join(t.TempDir(), "feedback")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(app.Close)
	return app
}

// git's own files stay unreachable under every name that opens them on some
// disk (decision 0218): macOS ignores case, HFS+ zero-width characters.
func TestGitIsRefusedUnderEverySpelling(t *testing.T) {
	for _, name := range []string{".git", ".GIT", ".Git", ".gi\u200ct"} {
		t.Run(name, func(t *testing.T) {
			root := editRoot(t)
			// On a disk that ignores case these are one directory.
			writeMarkdown(t, filepath.Join(root, ".git", "config"), "[core]\n")
			writeMarkdown(t, filepath.Join(root, name, "config"), "[core]\n")
			writeMarkdown(t, filepath.Join(root, name, "shot.png"), "png")
			writeMarkdown(t, filepath.Join(root, "Vendor", "kept.md"), "# Kept\n")
			app := newTestApp(t, root)
			config, image := url.QueryEscape(name+"/config"), url.QueryEscape(name+"/shot.png")
			for _, target := range []string{
				"/api/page?project=.&path=" + config,
				"/api/raw?project=.&path=" + image,
				"/api/image?project=.&path=" + image,
				"/api/format?project=.&path=" + config,
				"/api/tree?project=.&path=" + url.QueryEscape(name),
			} {
				if response := request(t, app, target); response.Code != http.StatusNotFound || strings.Contains(response.Body.String(), "[core]") {
					t.Errorf("GET %s = %d %s", target, response.Code, response.Body.String())
				}
			}
			response := post(t, app, "/api/save", encodeJSON(t, contract.SaveDocument{Project: root, Path: name + "/config", BaseRevision: revisionOf("[core]\n"), Content: "pwned\n"}), nil)
			if response.Code != http.StatusNotFound {
				t.Errorf("save = %d %s", response.Code, response.Body.String())
			}
			if content, _ := os.ReadFile(filepath.Join(root, name, "config")); string(content) != "[core]\n" {
				t.Errorf("config = %q; want unchanged", content)
			}
			draft := encodeJSON(t, map[string]any{"project": root, "path": name + "/config", "side": "new", "lines": []int{1, 1}, "body": "x"})
			if response := post(t, app, "/api/feedback-threads", draft, nil); response.Code < 400 || response.Code >= 500 {
				t.Errorf("comment = %d %s", response.Code, response.Body.String())
			}
			if tree := request(t, app, "/api/tree?project=.").Body.String(); strings.Contains(tree, `"config"`) || !strings.Contains(tree, "Vendor/kept.md") {
				t.Errorf("tree = %s", tree)
			}
		})
	}
}

// Every route that is not GET is refused without authentication, whatever is
// added later, but the buffer diff, which changes nothing.
func TestViewOnlyServerRefusesEveryMutatingRoute(t *testing.T) {
	root := editRoot(t)
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app := viewOnlyApp(t, root, nil)
	checked := 0
	for _, pattern := range app.routes.patterns {
		method, path, ok := strings.Cut(pattern, " ")
		if !ok {
			t.Errorf("%q answers every method", pattern)
			continue
		}
		if method == http.MethodGet || pattern == bufferDiffRoute {
			continue
		}
		checked++
		req := httptest.NewRequest(method, path+"?project=.&id=x", strings.NewReader("{}"))
		req.Host = "192.168.1.5:7971"
		req.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		app.ServeHTTP(response, req)
		var body errorResponse
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || response.Code != http.StatusForbidden || body.Code != contract.CodeReadOnly || body.Error != viewOnlyMessage {
			t.Errorf("%s = %d %s", pattern, response.Code, response.Body.String())
		}
	}
	if checked < 14 {
		t.Errorf("only %d mutating routes registered", checked)
	}
	diff := post(t, app, "/api/buffer-diff", encodeJSON(t, contract.BufferDiffRequest{Project: root, Path: "a.md", Content: "# B\n"}), nil)
	if diff.Code != http.StatusOK {
		t.Errorf("buffer diff = %d %s", diff.Code, diff.Body.String())
	}
	for target, want := range map[string]int{"/api/missing": http.StatusNotFound, "/api/page": http.StatusMethodNotAllowed} {
		if response := post(t, app, target, "{}", nil); response.Code != want {
			t.Errorf("POST %s = %d, want %d", target, response.Code, want)
		}
	}
	if _, page := requestPageData(t, app, "/api/page?project=.&path=a.md"); !page.ViewOnly {
		t.Error("the page does not say the server is view only")
	}
	if _, page := requestPageData(t, newTestApp(t, root), "/api/page?project=.&path=a.md"); page.ViewOnly {
		t.Error("a loopback server says it is view only")
	}
}

func TestViewOnlyServerStartsNoLanguageServer(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "main.go"), "package main\n")
	servers := lsp.NewManager([]lsp.Server{fakeServer}, lsp.Options{LookPath: func(string) (string, bool) {
		executable, err := os.Executable()
		return executable, err == nil
	}})
	app := viewOnlyApp(t, root, servers)
	navigationErrorCode(t, app, "/api/definition?project=.&path=main.go&line=1&column=1", true, http.StatusForbidden, contract.CodeNavigationViewOnly)
	status := requestStatus(t, app, "/api/navigation-status?project=.&path=main.go", true)
	if status.Enabled || status.Eligible || !strings.Contains(status.Reason, "without authentication") || status.Server == nil || status.Server.State != contract.LanguageServerStopped {
		t.Errorf("status = %+v", status)
	}
}

func TestEveryResponseRefusesFramesAndOtherOrigins(t *testing.T) {
	root := t.TempDir()
	writeMarkdown(t, filepath.Join(root, "icon.svg"), "<svg/>")
	app := newTestApp(t, root)
	for target, status := range map[string]int{
		"/": 200, "/api/projects": 200, "/api/missing": 404, "/api/raw?project=.&path=icon.svg": 200, "/api/image?project=.&path=icon.svg": 200,
	} {
		response := request(t, app, target)
		header := response.Header()
		if response.Code != status || header.Get("X-Frame-Options") != "DENY" || header.Get("Cross-Origin-Resource-Policy") != "same-origin" ||
			!strings.Contains(header.Get("Content-Security-Policy"), "frame-ancestors 'none'") {
			t.Errorf("GET %s = %d %v", target, response.Code, header)
		}
		if sandboxed := strings.HasPrefix(header.Get("Content-Security-Policy"), "sandbox;"); sandboxed != strings.Contains(target, "icon.svg") {
			t.Errorf("GET %s Content-Security-Policy = %q", target, header.Get("Content-Security-Policy"))
		}
	}
}

// A publisher chooses its Host header, so it never chooses what opens in the
// owner's browser: the server names only the view.
func TestPublishedWalkthroughOpensWithoutTheRequestsHost(t *testing.T) {
	root, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	writeMarkdown(t, filepath.Join(root, "a.md"), "# A\n")
	app, opened := walkthroughApp(t, root)
	body := draftJSON(t, walkthrough.Draft{Project: root, ID: "tour", Title: "Tour", Open: true, Steps: []walkthrough.Step{{Title: "One", Body: "x"}}})
	req := httptest.NewRequest(http.MethodPost, "/api/walkthroughs", strings.NewReader(body))
	req.Host = "203.0.113.9:80"
	req.Header.Set("Content-Type", "application/json")
	response := httptest.NewRecorder()
	app.ServeHTTP(response, req)
	if response.Code != http.StatusCreated {
		t.Fatalf("publish = %d %s", response.Code, response.Body.String())
	}
	select {
	case view := <-opened:
		if want := "/view?" + (url.Values{"project": {root}, "wt": {"tour"}}).Encode(); view != want {
			t.Errorf("opened %q, want %q", view, want)
		}
	case <-time.After(5 * time.Second):
		t.Error("nothing opened")
	}
}
