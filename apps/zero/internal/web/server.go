// Package web serves an indexed local file workspace and document views.
package web

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"sync"

	"github.com/flexdinesh/zero/internal/app"
	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/lsp"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/watch"
	"github.com/flexdinesh/zero/pkg/buildidentity"
	"github.com/flexdinesh/zero/pkg/contract"
)

// Config controls project discovery and the live file scan performed for each
// request. Roots confine every project; ScanDepth bounds repository discovery;
// Depth and TreeBudget bound the file scan within a project (decision 0206).
type Config struct {
	// Roots is required; requests read it once each, so it may grow while
	// serving.
	Roots     *projects.RootSet
	ScanDepth int
	// ScanDepthExplicit reports that the user set ScanDepth (decision 0194).
	ScanDepthExplicit bool
	Depth             int
	// TreeBudget is app.Config.TreeBudget; zero or less is the default.
	TreeBudget int
	// Types decides presentation; every file below a root, outside the
	// always-skipped folders, is in scope.
	Types *document.Registry
	// LanguageServers runs language servers for requests that opt in; nil
	// uses the built-in servers for Types' text families. The App
	// closes it.
	LanguageServers *lsp.Manager
	// LiveUpdates follows the projects browsers show (decision 0050); nil
	// uses watch.DefaultOptions. The App closes it.
	LiveUpdates *watch.Hub
	// WalkthroughDirectory stores published walkthroughs; empty uses
	// walkthrough.DefaultDirectory.
	WalkthroughDirectory string
	// FeedbackDirectory stores review feedback; empty uses
	// feedback.DefaultDirectory.
	FeedbackDirectory string
	// OpenBrowser opens a published walkthrough's view when it asks to be
	// opened; nil never opens one. view is a path and query on this server:
	// the caller knows its address, and a request's Host header is only what
	// the publisher claims (decision 0218).
	OpenBrowser func(view string) error
	// SessionKey names the session whose browser memory a page reads
	// (/api/projects sessionKey); empty uses the roots joined by newlines.
	SessionKey string
	// Presence serves /api/presence and asks pages to hold it while open,
	// for a server whose lifetime follows its UIs (decision 0098).
	Presence bool
	// RootControl serves POST and DELETE /api/roots and lets
	// /api/directories browse the whole host (decision 0146); nil serves
	// Roots as they are.
	RootControl app.RootControl
	// Server describes the running server for problem reports (decision
	// 0152).
	Server app.ServerInfo
	// Log records failed requests, language servers, and live update
	// fallbacks, and each request at debug level (decision 0152); nil
	// discards.
	Log *slog.Logger
	// Unauthenticated reports that the server listens beyond loopback
	// without authentication, so it is view only: every write is refused and
	// no language server starts (decisions 0196, 0218).
	Unauthenticated bool
	// GitEnvironment returns the variables git and its hooks run with
	// (decision 0209); nil uses this process's.
	GitEnvironment func(context.Context) []string
}

// App adapts the application layer (internal/app) to the HTTP API.
type App struct {
	config Config
	// app holds the domain services (decision 0080).
	app *app.App
	// roots are the canonical served roots; the browser keys stored state by
	// them. Each request takes one List snapshot.
	roots    *projects.RootSet
	openFile func(string) (fs.File, error)
	shell    string
	servers  *lsp.Manager
	watches  *watch.Hub
	routes   *routeTable
	// handler is routes behind the request log.
	handler http.Handler
	log     *slog.Logger
	// stopping ends presence streams, which follow no subscription.
	stopping     chan struct{}
	stoppingOnce sync.Once
}

// errorResponse is every JSON error body (contract.ErrorResponse). Code,
// when set, names a failure the browser handles specially.
type errorResponse = contract.ErrorResponse

const (
	noProjectMessage          = app.NoProjectMessage
	projectUnavailableMessage = app.ProjectUnavailableMessage
	insideRepositoryMessage   = app.InsideRepositoryMessage
)

// New constructs a request-time scanning web interface.
func New(config Config) (*App, error) {
	shell, err := fs.ReadFile(assets, "dist/index.html")
	if err != nil {
		return nil, err
	}

	if config.Types == nil {
		config.Types = document.Builtins()
	}
	if config.Roots == nil {
		return nil, errors.New("web: no roots")
	}
	if config.Log == nil {
		config.Log = slog.New(slog.DiscardHandler)
	}
	if config.LanguageServers == nil {
		config.LanguageServers = lsp.NewManager(builtinServers(config.Types), lsp.Options{Log: config.Log})
	}
	if err := checkLanguageServers(config.LanguageServers.Servers(), config.Types); err != nil {
		return nil, err
	}
	if config.LiveUpdates == nil {
		options := watch.DefaultOptions()
		options.Log = config.Log
		config.LiveUpdates = watch.NewHub(options)
	}
	// Browser settings are read before any API call. Stamp the shell so a dev
	// server reusing a stable server's localhost port starts with its own storage.
	page := strings.Replace(string(shell), `data-install="zero"`, `data-install="`+buildidentity.Name()+`"`, 1)
	a := &App{config: config, roots: config.Roots, openFile: openFile, shell: page, servers: config.LanguageServers, watches: config.LiveUpdates, stopping: make(chan struct{})}
	a.app, err = app.New(app.Config{
		Roots:             config.Roots,
		ScanDepth:         config.ScanDepth,
		ScanDepthExplicit: config.ScanDepthExplicit,
		Depth:             config.Depth,
		TreeBudget:        config.TreeBudget,
		Types:             config.Types,
		LanguageServers:   config.LanguageServers,
		SessionKey:        config.SessionKey,
		Presence:          config.Presence,
		// Reads go through the App's openFile, which tests replace.
		OpenFile:             func(name string) (fs.File, error) { return a.openFile(name) },
		Watches:              config.LiveUpdates,
		WalkthroughDirectory: config.WalkthroughDirectory,
		FeedbackDirectory:    config.FeedbackDirectory,
		RootControl:          config.RootControl,
		Server:               config.Server,
		Unauthenticated:      config.Unauthenticated,
		GitEnvironment:       config.GitEnvironment,
	})
	if err != nil {
		return nil, err
	}
	a.routes = a.newRoutes()
	a.log = config.Log
	a.handler = a.logged(a.routes)
	if config.Unauthenticated {
		a.handler = a.logged(a.viewOnly(a.routes))
	}
	return a, nil
}

// Application is the application layer this App adapts, for in-process
// clients (pkg/client).
func (a *App) Application() *app.App { return a.app }

// builtinServers intersects each built-in server with the registered text families.
func builtinServers(types *document.Registry) []lsp.Server {
	text := map[string]bool{}
	for _, family := range types.Types() {
		text[family.ID] = family.HasTextSource()
	}
	var servers []lsp.Server
	for _, server := range lsp.Builtins() {
		families := map[string]string{}
		for family, language := range server.Families {
			if text[family] {
				families[family] = language
			}
		}
		if len(families) > 0 {
			server.Families = families
			servers = append(servers, server)
		}
	}
	return servers
}

// checkLanguageServers rejects unknown, non-text, and ambiguously served families.
func checkLanguageServers(servers []lsp.Server, types *document.Registry) error {
	text := map[string]bool{}
	for _, family := range types.Types() {
		text[family.ID] = family.HasTextSource()
	}
	covered := map[string]string{}
	for _, server := range servers {
		if len(server.WorkspaceFiles) > 0 {
			if _, err := files.NewNameFilter(server.WorkspaceFiles); err != nil {
				return fmt.Errorf("language server %s workspace files: %w", server.Name, err)
			}
		}
		for family, language := range server.Families {
			if !text[family] {
				return fmt.Errorf("language server %s serves %q, which is not a registered text family", server.Name, family)
			}
			if language == "" {
				return fmt.Errorf("language server %s has no language ID for %q", server.Name, family)
			}
			if previous, ok := covered[family]; ok {
				return fmt.Errorf("language servers %s and %s both serve %q", previous, server.Name, family)
			}
			covered[family] = server.Name
		}
	}
	return nil
}

// Close ends event streams and stops running language servers.
func (a *App) Close() {
	a.StopLiveUpdates()
	a.servers.Close()
}

// StopLiveUpdates ends every event stream and walkthrough and feedback
// notice subscription and stops watching, so a server shutdown need not wait for
// streams that never end on their own.
func (a *App) StopLiveUpdates() {
	a.watches.Close()
	a.app.Walkthroughs.CloseNotices()
	a.app.Feedback.CloseNotices()
	a.stoppingOnce.Do(func() { close(a.stopping) })
}

func openFile(name string) (fs.File, error) { return os.Open(name) }

// writeError writes err as an errorResponse with its kind's status.
func writeError(w http.ResponseWriter, err error) {
	failure := app.AsError(err)
	writeJSON(w, contract.HTTPStatus(failure.Kind), failure.Response())
}

// statusOf is the status an operation's outcome answers: 200, or err's kind.
func statusOf(err error) int {
	if err == nil {
		return http.StatusOK
	}
	return contract.HTTPStatus(app.AsError(err).Kind)
}
