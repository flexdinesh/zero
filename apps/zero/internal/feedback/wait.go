package feedback

import (
	"context"
	"time"
)

// WaitPoll is how often Await reads the store.
const WaitPoll = time.Second

// WaitOptions tune Await: Quiet is how long no write must touch the feedback
// before it returns (0 returns as soon as threads await the agent); Poll is
// how often the store is read, WaitPoll when not positive.
type WaitOptions struct {
	Quiet time.Duration
	Poll  time.Duration
}

// Await blocks until threads of repository's feedback id, or of branch's
// feedback when id is empty, await the agent and no write has touched it
// for options.Quiet (decision 0198). A branch without feedback is waited on
// until some is created. It polls the store, which needs no server and
// decodes only files that changed, and returns ctx's error when ctx ends,
// or ErrNotFound when feedback id is deleted.
func (s *Service) Await(ctx context.Context, repository, branch, id string, options WaitOptions) error {
	poll := options.Poll
	if poll <= 0 {
		poll = WaitPoll
	}
	ticker := time.NewTicker(poll)
	defer ticker.Stop()
	var (
		seen       bool
		last       time.Time
		quietUntil time.Time
	)
	for {
		summary, found, err := s.watched(repository, branch, id)
		if err != nil {
			return err
		}
		now := time.Now()
		switch {
		case found && !seen:
			// The first read: the quiet window runs from the last write.
			quietUntil = now.Add(options.Quiet - s.now().Sub(summary.UpdatedAt))
			seen, last = true, summary.UpdatedAt
		case found && !summary.UpdatedAt.Equal(last):
			// A write since the last read restarts the window.
			quietUntil = now.Add(options.Quiet)
			last = summary.UpdatedAt
		}
		if found && summary.AwaitingAgent > 0 && !now.Before(quietUntil) {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

// watched is the summary of feedback id, or of branch's feedback when id is
// empty, and whether there is one. Feedback id that is gone is ErrNotFound.
func (s *Service) watched(repository, branch, id string) (Summary, bool, error) {
	summaries, err := s.store.List(repository)
	if err != nil {
		return Summary{}, false, err
	}
	for _, summary := range summaries {
		if (id != "" && summary.ID == id) || (id == "" && summary.Branch == branch) {
			return summary, true, nil
		}
	}
	if id != "" {
		return Summary{}, false, ErrNotFound
	}
	return Summary{}, false, nil
}
