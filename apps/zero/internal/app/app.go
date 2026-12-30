// Package app is zero's transport-agnostic application layer (decision
// 0080): per-domain services whose operations take and return pkg/contract
// types and fail with *Error (a kind and an optional code). It knows no HTTP;
// internal/web adapts it to HTTP, and pkg/client calls it in process.
package app

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"strings"

	"github.com/flexdinesh/zero/internal/document"
	"github.com/flexdinesh/zero/internal/feedback"
	"github.com/flexdinesh/zero/internal/files"
	"github.com/flexdinesh/zero/internal/gitwrite"
	"github.com/flexdinesh/zero/internal/lsp"
	"github.com/flexdinesh/zero/internal/projects"
	"github.com/flexdinesh/zero/internal/walkthrough"
	"github.com/flexdinesh/zero/internal/watch"
)

// Config composes the application. Roots confine every project; ScanDepth
// bounds repository discovery; TreeBudget and Depth bound the file scan
// within a project (decision 0206).
type Config struct {
	// Roots is required; each operation reads one snapshot, so it may grow
	// while serving.
	Roots     *projects.RootSet
	ScanDepth int
	// ScanDepthExplicit reports that the user set ScanDepth, which then
	// bounds discovery in broad roots too; else they use
	// projects.BroadScanDepth (decision 0194).
	ScanDepthExplicit bool
	// Depth is the deepest folder a project's scan reads (negative:
	// unlimited); deeper folders are listed unread (decision 0206).
	Depth int
	// TreeBudget is the entries a project's scan reads before it lists the
	// folders left unread; zero or less uses DefaultTreeBudget.
	TreeBudget int
	// Types decides presentation and is required; every file below a root,
	// outside the always-skipped folders, is in scope.
	Types *document.Registry
	// LanguageServers answers code navigation; nil serves none. Its owner
	// closes it.
	LanguageServers *lsp.Manager
	// SessionKey names the session whose browser memory a page reads; empty
	// uses the roots joined by newlines.
	SessionKey string
	// Presence reports that pages should hold /api/presence while open.
	Presence bool
	// OpenFile opens indexed files; nil uses os.Open.
	OpenFile func(name string) (fs.File, error)
	// Watches follows projects for live updates; Events requires it.
	Watches *watch.Hub
	// StatsBudget bounds the bytes one compare-stats read takes; zero or
	// less uses DefaultStatsBudget.
	StatsBudget int64
	// WalkthroughDirectory stores published walkthroughs; empty uses
	// walkthrough.DefaultDirectory.
	WalkthroughDirectory string
	// FeedbackDirectory stores review feedback; empty uses
	// feedback.DefaultDirectory.
	FeedbackDirectory string
	// RootControl opens folders anywhere on the host and stops serving
	// roots (decision 0146); nil serves Roots as they are.
	RootControl RootControl
	// Server describes the running server for problem reports (decision
	// 0152).
	Server ServerInfo
	// Unauthenticated reports that the server listens beyond loopback
	// without authentication, so it saves nothing (decision 0196) and starts
	// no language server (decision 0218).
	Unauthenticated bool
	// GitEnvironment returns the variables git and its hooks run with
	// (decision 0209); nil uses this process's.
	GitEnvironment func(context.Context) []string
}

// App holds the domain services. Each is safe for concurrent use.
type App struct {
	Projects      *Projects
	Documents     *Documents
	Events        *Events
	SourceControl *SourceControl
	Committing    *Committing
	Navigation    *Navigation
	Metrics       *Metrics
	Diagnostics   *Diagnostics
	Walkthroughs  *Walkthroughs
	Feedback      *Feedback
}

// state is the configuration every service shares.
type state struct {
	config Config
	// scans keeps followed projects' indexes (decision 0192).
	scans *scanCache
	// scopes are what each project's scan reads past its budget (decision
	// 0206).
	scopes *treeScopes
	// saves serializes saves per file (decision 0196).
	saves *pathLocks
}

// New composes the services over config.
func New(config Config) (*App, error) {
	if config.Roots == nil {
		return nil, errors.New("app: no roots")
	}
	if config.Types == nil {
		return nil, errors.New("app: no document types")
	}
	if config.LanguageServers == nil {
		config.LanguageServers = lsp.NewManager(nil, lsp.Options{})
	}
	if config.OpenFile == nil {
		config.OpenFile = func(name string) (fs.File, error) { return os.Open(name) }
	}
	if config.WalkthroughDirectory == "" {
		directory, err := walkthrough.DefaultDirectory()
		if err != nil {
			return nil, err
		}
		config.WalkthroughDirectory = directory
	}
	if config.FeedbackDirectory == "" {
		directory, err := feedback.DefaultDirectory()
		if err != nil {
			return nil, err
		}
		config.FeedbackDirectory = directory
	}
	if config.TreeBudget <= 0 {
		config.TreeBudget = DefaultTreeBudget
	}
	shared := &state{config: config, scopes: newTreeScopes(), saves: &pathLocks{}}
	generation := func(string) (uint64, bool) { return 0, false }
	if config.Watches != nil {
		generation = config.Watches.Generation
	}
	shared.scans = newScanCache(scanCacheLimit, generation, func(root string) (*files.Index, error) {
		return files.Scan(root, shared.scanOptions(root), func(string) bool { return true })
	})
	shared.scans.version = shared.scopes.version
	targets := walkthroughTargets{roots: config.Roots, types: config.Types, openFile: config.OpenFile}
	walkthroughs := &Walkthroughs{state: shared, service: walkthrough.NewService(walkthrough.NewStore(config.WalkthroughDirectory), targets)}
	reviews := &Feedback{state: shared, service: feedback.NewService(feedback.NewStore(config.FeedbackDirectory))}
	source := &SourceControl{state: shared, blames: newBlameCache()}
	return &App{
		Projects:      &Projects{state: shared},
		Documents:     &Documents{state: shared},
		Events:        &Events{state: shared, notices: &walkthroughs.notices, feedback: &reviews.notices, feedbackRepository: reviews.repository},
		SourceControl: source,
		Committing:    &Committing{state: shared, source: source, git: &gitwrite.Git{Environment: config.GitEnvironment}, checkouts: map[string]*checkout{}},
		Navigation:    &Navigation{state: shared, servers: config.LanguageServers},
		Metrics:       &Metrics{},
		Diagnostics:   newDiagnostics(shared),
		Walkthroughs:  walkthroughs,
		Feedback:      reviews,
	}, nil
}

// navigationSupported reports whether a family has a language server
// (page-level navigationSupported).
func (s *state) navigationSupported(family string) bool {
	_, ok := s.config.LanguageServers.ServerFor(family)
	return ok
}

// sessionKey names the session whose browser memory a page reads:
// Config.SessionKey, else the served roots joined by newlines.
func (s *state) sessionKey(roots []string) string {
	if s.config.SessionKey != "" {
		return s.config.SessionKey
	}
	return strings.Join(roots, "\n")
}

// scan reads root's index, reusing a followed project's (decision 0192).
// Callers treat the index as read-only: it may be shared.
func (s *state) scan(root string) (*files.Index, error) {
	return s.scans.get(root)
}

// scanOptions is what root's scan reads now (decision 0206).
func (s *state) scanOptions(root string) files.ScanOptions {
	options, _ := s.scopes.options(root, s.config)
	return options
}

func warningStrings(warnings []files.Warning) []string {
	result := make([]string, len(warnings))
	for i, warning := range warnings {
		result[i] = warning.Error()
	}
	return result
}

// mapSlice maps values, keeping nil nil so encodings match the domain's.
func mapSlice[T, U any](values []T, convert func(T) U) []U {
	if values == nil {
		return nil
	}
	result := make([]U, len(values))
	for i, value := range values {
		result[i] = convert(value)
	}
	return result
}
