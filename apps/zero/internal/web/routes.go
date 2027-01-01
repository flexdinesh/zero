package web

import (
	"encoding/json"
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/contract"
)

// contentSecurityPolicy lets pages load only zero's own scripts, styles,
// fonts, and workers.
const contentSecurityPolicy = "default-src 'none'; img-src 'self' data: blob: http: https:; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

// fileContentSecurityPolicy sandboxes a project's own bytes, so an SVG or
// image opened by its address runs nothing in zero's origin.
const fileContentSecurityPolicy = "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"

// ServeHTTP serves under the zero HostPolicy: localhost and IP literals.
func (a *App) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	a.serve(HostPolicy{}, w, r)
}

// Handler serves under policy, for a listener that is reached by name, such
// as through a Tailscale proxy (decision 0126).
func (a *App) Handler(policy HostPolicy) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { a.serve(policy, w, r) })
}

// serve refuses requests for hosts policy does not allow, then routes. Every
// request rescans the project it names.
func (a *App) serve(policy HostPolicy, w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Security-Policy", contentSecurityPolicy)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// No other site shows zero in a frame or loads what it serves (decision
	// 0218).
	w.Header().Set("X-Frame-Options", "DENY")
	w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
	if !policy.Allows(r.Host) {
		http.Error(w, "forbidden host", http.StatusForbidden)
		return
	}
	a.handler.ServeHTTP(w, r)
}

// HostPolicy is which Host headers a listener answers. A site that rebinds
// its own hostname to this address is refused, so other origins cannot read
// served files. localhost and IP literals name this machine directly and are
// always allowed; a name is allowed only when listed.
type HostPolicy struct {
	// AllowedHosts are further names, without a port, matched without case.
	// List only names whose requests a trusted proxy delivers.
	AllowedHosts []string
}

// Allows reports whether policy answers host, a Host header with an optional
// port.
func (p HostPolicy) Allows(host string) bool {
	if name, _, err := net.SplitHostPort(host); err == nil {
		host = name
	}
	host = strings.TrimSuffix(strings.TrimPrefix(host, "["), "]")
	if strings.EqualFold(host, "localhost") || net.ParseIP(host) != nil {
		return true
	}
	host = strings.TrimSuffix(host, ".")
	for _, allowed := range p.AllowedHosts {
		if allowed = strings.TrimSuffix(allowed, "."); allowed != "" && strings.EqualFold(host, allowed) {
			return true
		}
	}
	return false
}

// Guard refuses requests for hosts policy does not allow before next, for
// what a listener answers outside the web app.
func (p HostPolicy) Guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !p.Allows(r.Host) {
			http.Error(w, "forbidden host", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// apiHandler serves one JSON endpoint from its query.
type apiHandler func(w http.ResponseWriter, r *http.Request, query url.Values)

// routeTable is a ServeMux that remembers its patterns.
type routeTable struct {
	http.ServeMux
	patterns []string
}

func (t *routeTable) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	t.patterns = append(t.patterns, pattern)
	t.ServeMux.HandleFunc(pattern, handler)
}

// bufferDiffRoute is the one route other than GET that changes nothing: it
// compares text the page sends.
const bufferDiffRoute = "POST /api/buffer-diff"

const viewOnlyMessage = "This server shares files without authentication, so it is view only."

// viewOnly refuses every request that is not GET before its route runs: on a
// server without authentication any visitor could write (decision 0218). A
// route that changes nothing must be named here to be reachable.
func (a *App) viewOnly(routes *routeTable) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			// No pattern is a missing route or method, which the mux answers.
			if _, pattern := routes.Handler(r); pattern != "" && pattern != bufferDiffRoute {
				w.Header().Set("Content-Type", "application/json; charset=utf-8")
				w.Header().Set("Cache-Control", "no-store")
				writeJSON(w, http.StatusForbidden, errorResponse{Error: viewOnlyMessage, Code: contract.CodeReadOnly})
				return
			}
		}
		routes.ServeHTTP(w, r)
	})
}

// newRoutes lists every endpoint. All are GET but publishing and deleting
// walkthroughs, writing feedback, saving and comparing edited documents,
// committing, and changing served folders; JSON endpoints are never cached.
func (a *App) newRoutes() *routeTable {
	mux := &routeTable{}
	api := func(path string, handler apiHandler) {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			handler(w, r, r.URL.Query())
		})
	}

	mux.HandleFunc("GET /{$}", a.serveShellPage)
	mux.HandleFunc("GET /view", a.serveShellPage)
	// The desktop app's composer (decision 0184) is the shell on a route
	// of its own, which reads what it shows from the app's bridge.
	mux.HandleFunc("GET /composer", func(w http.ResponseWriter, _ *http.Request) {
		a.serveShell(w)
	})
	mux.HandleFunc("GET /assets/{name...}", func(w http.ResponseWriter, r *http.Request) {
		a.serveFrontendAsset(w, r.PathValue("name"))
	})
	// The shell links its icons under /assets; some clients only ask for
	// /favicon.ico (decision 0225).
	mux.HandleFunc("GET /favicon.ico", func(w http.ResponseWriter, _ *http.Request) {
		a.serveFrontendAsset(w, "icons/"+buildidentity.Name()+"/favicon.ico")
	})
	for path, asset := range noticeAssets {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, _ *http.Request) { a.serveAsset(w, asset) })
	}

	// Projects.
	api("/api/projects", func(w http.ResponseWriter, r *http.Request, _ url.Values) { a.serveProjects(w, r) })
	api("/api/directories", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		a.serveDirectories(w, query.Get("path"))
	})

	// Documents and search.
	api("/api/page", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		selected, required := query["path"]
		name := ""
		if len(selected) > 0 {
			name = selected[0]
		}
		a.servePageData(w, query.Get("project"), name, query.Get("at"), required)
	})
	api("/api/tree", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		a.serveTree(w, contract.TreeRequest{Project: query.Get("project"), Path: query.Get("path"), All: query.Get("all") == "1"})
	})
	api("/api/format", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		a.serveFormat(w, query.Get("project"), query.Get("path"), query.Get("at"))
	})
	api("/api/search-documents", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		a.serveSearchDocuments(w, query.Get("project"))
	})
	mux.HandleFunc("GET /api/raw", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		a.serveRaw(w, query.Get("project"), query.Get("path"))
	})
	mux.HandleFunc("GET /api/image", func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		a.serveImage(w, contract.ImageRequest{Project: query.Get("project"), Path: query.Get("path"), At: query.Get("at")})
	})

	// Code navigation.
	api("/api/navigation-status", a.serveNavigationStatus)
	api("/api/definition", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveNavigation(w, r, query, false) })
	api("/api/references", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveNavigation(w, r, query, true) })

	// Source Control.
	api("/api/changes", func(w http.ResponseWriter, r *http.Request, query url.Values) {
		a.serveChanges(w, r, query.Get("project"))
	})
	api("/api/diff", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveDiffs(w, r, query) })
	api("/api/commits", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveCommits(w, r, query) })
	api("/api/commit-files", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveCommitFiles(w, r, query) })
	api("/api/branch-files", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveBranchFiles(w, r, query) })
	api("/api/branch-stack", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveBranchStack(w, r, query) })
	api("/api/range-files", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveRangeFiles(w, r, query) })
	api("/api/refs", func(w http.ResponseWriter, _ *http.Request, query url.Values) { a.serveRefs(w, query) })
	api("/api/compare-stats", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveCompareStats(w, r, query) })
	api("/api/blame", func(w http.ResponseWriter, r *http.Request, query url.Values) { a.serveBlame(w, r, query) })

	// Walkthroughs (decision 0047).
	api("/api/walkthroughs", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		summaries, err := a.app.Walkthroughs.List(query.Get("project"))
		writeResult(w, summaries, err)
	})
	api("/api/walkthrough", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		stored, err := a.app.Walkthroughs.Get(query.Get("project"), query.Get("id"))
		writeResult(w, stored, err)
	})
	mux.HandleFunc("GET /api/walkthrough-schema", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/schema+json")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(a.app.Walkthroughs.Schema())
	})
	mux.HandleFunc("POST /api/walkthroughs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		a.servePublishWalkthrough(w, r)
	})
	mux.HandleFunc("DELETE /api/walkthroughs", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		query := r.URL.Query()
		a.serveDeleteWalkthrough(w, r, query.Get("project"), query.Get("id"))
	})

	// Review feedback (decision 0120).
	api("/api/feedback", a.serveFeedback)
	api("/api/feedback-list", func(w http.ResponseWriter, _ *http.Request, query url.Values) {
		summaries, err := a.app.Feedback.List(contract.FeedbackListRequest{Project: query.Get("project")})
		writeResult(w, summaries, err)
	})
	write := func(pattern string, handler http.HandlerFunc) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
			w.Header().Set("Cache-Control", "no-store")
			handler(w, r)
		})
	}
	write("POST /api/feedback-threads", a.serveCreateFeedbackThread)
	write("POST /api/feedback-messages", a.servePostFeedbackMessage)
	write("DELETE /api/feedback-threads", func(w http.ResponseWriter, r *http.Request) { a.serveDeleteFeedback(w, r, true) })
	write("DELETE /api/feedback", func(w http.ResponseWriter, r *http.Request) { a.serveDeleteFeedback(w, r, false) })
	// Screenshots of visual threads (decision 0176).
	write("POST /api/feedback-attachments", a.serveUploadFeedbackAttachment)
	mux.HandleFunc("GET /api/feedback-attachment", a.serveFeedbackAttachment)

	// Editing (decision 0196).
	write("POST /api/save", a.serveSave)
	write(bufferDiffRoute, a.serveBufferDiff)

	// Committing (decision 0209).
	api("/api/commit", func(w http.ResponseWriter, r *http.Request, query url.Values) {
		state, err := a.app.Committing.State(r.Context(), query.Get("project"))
		writeResult(w, state, err)
	})
	write("POST /api/stage", a.serveStage)
	write("POST /api/commit", a.serveCommit)
	write("DELETE /api/commit", a.serveCancelCommit)
	write("POST /api/undo-commit", a.serveUndoCommit)

	// Served folders (decision 0146).
	write("POST /api/roots", a.serveOpenRoot)
	write("DELETE /api/roots", a.serveRemoveRoot)

	// Live updates (decision 0050).
	mux.HandleFunc("GET /api/events", a.serveEvents)
	if a.config.Presence {
		mux.HandleFunc("GET /api/presence", a.servePresence)
	}

	api("/api/diagnostics", func(w http.ResponseWriter, _ *http.Request, _ url.Values) {
		writeJSON(w, http.StatusOK, a.app.Diagnostics.Report())
	})
	api("/api/metrics", func(w http.ResponseWriter, _ *http.Request, _ url.Values) {
		writeJSON(w, http.StatusOK, a.app.Metrics.Sample())
	})
	return mux
}

// serveShellPage serves the app shell at once: it embeds no page, so a
// project's scan never delays the first paint (decision 0192). The page reads
// /api/page and /api/tree itself.
func (a *App) serveShellPage(w http.ResponseWriter, _ *http.Request) {
	a.serveShell(w)
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
