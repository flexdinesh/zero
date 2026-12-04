// Package link parses what opens the Zero app: zero:// links and
// command-line arguments. It is pure: no I/O.
//
// The CLI prints these links (decisions 0063, 0098, 0128):
//
//	zero://local/?project=<abs>&path=<rel>   the local daemon
//	zero://<id>/?project=<abs>&path=<rel>    a saved connection: r-… remote, s-… sandbox
//
// A link names a connection and carries no secret or address: `zero connect`
// and `zero attach` save them. The route is "/" or "/view". The query and fragment are the web
// app's.
package link

import (
	"errors"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/flexdinesh/zero/pkg/connection"
)

// Target is a parsed link: where it points and what it shows there.
type Target struct {
	// Connection is connection.Local or a saved connection's id.
	Connection string
	// Route, RawQuery, and Fragment are the link's, for the web app. Fragment
	// stays percent-encoded: the web app decodes it itself.
	Route    string
	RawQuery string
	Fragment string
}

// ErrInvalid reports a link the Zero app does not open.
var ErrInvalid = errors.New("not a zero link")

// Parse accepts a link for the installation's registered scheme.
func Parse(scheme, raw string) (Target, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != scheme || u.User != nil || u.Opaque != "" {
		return Target{}, ErrInvalid
	}
	route := u.Path
	if route == "" {
		route = "/"
	}
	if route != "/" && route != "/view" {
		return Target{}, ErrInvalid
	}
	if u.Host != connection.Local && !connection.IsID(u.Host) {
		return Target{}, ErrInvalid
	}
	return Target{Connection: u.Host, Route: route, RawQuery: u.RawQuery, Fragment: u.EscapedFragment()}, nil
}

// AppPath is the link's route, query, and fragment on the web app.
func (t Target) AppPath() string {
	u := url.URL{Path: t.Route, RawQuery: t.RawQuery}
	if t.Fragment == "" {
		return u.String()
	}
	return u.String() + "#" + t.Fragment
}

// Request is what one launch, or a second instance, asks for.
type Request struct {
	// Link is set when the arguments carry a zero:// link.
	Link *Target
	// Path is an absolute directory to open through the daemon, as
	// `zero [path]` does; empty when none was given.
	Path string
}

// FromArgs reads a command line, without the program name: the first
// desktop link wins, and one for another install is an error. Otherwise the
// first non-flag argument names a path, made absolute against workingDir.
func FromArgs(scheme string, args []string, workingDir string) (Request, error) {
	for _, arg := range args {
		prefix, _, found := strings.Cut(arg, "://")
		if found && (strings.EqualFold(prefix, "zero") || strings.EqualFold(prefix, "zero-dev")) {
			target, err := Parse(scheme, arg)
			if err != nil {
				return Request{}, err
			}
			return Request{Link: &target}, nil
		}
	}
	for _, arg := range args {
		if arg == "" || strings.HasPrefix(arg, "-") {
			continue
		}
		path := arg
		if !filepath.IsAbs(path) {
			path = filepath.Join(workingDir, path)
		}
		return Request{Path: filepath.Clean(path)}, nil
	}
	return Request{}, nil
}
