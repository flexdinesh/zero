package main

import (
	"sync"
	"time"
)

// firstPage decides the first window's page. Links can arrive before any window
// exists: macOS delivers one at launch, and a second instance can send one
// while the daemon is still starting. The latest wins over what the arguments
// asked for; once a window exists, each connection opens its own. A link that
// launches the app is its first window: the local window opens on its own
// only when nothing asked for a page (decision 0205).
type firstPage struct {
	mu     sync.Mutex
	opened bool
	// pending is a page asked for; link a raw link claimed on the main
	// thread, resolved when the window opens. The latest of the two wins.
	pending string
	link    string
}

// firstSource tells where the first window's page came from.
type firstSource string

const (
	fromStart   firstSource = "start"
	fromRequest firstSource = "request"
	fromLink    firstSource = "link"
	// fromRefused is a claimed link that resolve refused: the start page opens.
	fromRefused firstSource = "refused link"
)

// open creates the window on the start page, or on the page a link asked for
// meanwhile, resolving a claimed link with resolve. Requests wait until
// create has returned, so none is lost.
func (f *firstPage) open(start string, resolve func(raw string) (string, bool), create func(first string)) firstSource {
	f.mu.Lock()
	defer f.mu.Unlock()
	source := fromStart
	switch {
	case f.pending != "":
		start, source = f.pending, fromRequest
	case f.link != "":
		source = fromRefused
		if page, ok := resolve(f.link); ok {
			start, source = page, fromLink
		}
	}
	create(start)
	f.opened = true
	return source
}

// claim keeps raw, a link not yet parsed, for the first page. It does no
// work and never waits, so a link event can claim the first window on the
// main thread before the window opens (decision 0205): open holds the lock
// while creating the window, which waits for the main thread. False once the
// window exists or is opening, and the caller loads raw as a request does.
func (f *firstPage) claim(raw string) bool {
	if !f.mu.TryLock() {
		return false
	}
	defer f.mu.Unlock()
	if f.opened {
		return false
	}
	f.pending, f.link = "", raw
	return true
}

// request keeps target for the first page; false once the window exists and
// the caller loads it there.
func (f *firstPage) request(target string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.opened {
		return false
	}
	f.pending, f.link = target, ""
	return true
}

// crashReloadEvery bounds reloading a crashed page. A page that crashes on
// load would otherwise reload forever.
const crashReloadEvery = 30 * time.Second

// reloadLimiter allows one reload per crashReloadEvery.
type reloadLimiter struct {
	mu   sync.Mutex
	last time.Time
}

func (r *reloadLimiter) allow(now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.last.IsZero() && now.Sub(r.last) < crashReloadEvery {
		return false
	}
	r.last = now
	return true
}
