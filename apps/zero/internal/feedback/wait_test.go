package feedback

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"
)

const waitPoll = 5 * time.Millisecond

// awaitAsync runs Await in the background and reports its result.
func awaitAsync(ctx context.Context, service *Service, branch, id string, quiet time.Duration) <-chan error {
	done := make(chan error, 1)
	go func() { done <- service.Await(ctx, "r", branch, id, WaitOptions{Quiet: quiet, Poll: waitPoll}) }()
	return done
}

func userThread(t *testing.T, service *Service, id string) Feedback {
	t.Helper()
	stored, _, err := service.AddThread(Target{Repository: "r", Branch: "main", ID: id, Project: "/p"}, NewThread{Anchor: lineAnchor("a", 1, 1), Author: AuthorUser, Body: "fix"})
	if err != nil {
		t.Fatal(err)
	}
	return stored
}

func expectPending(t *testing.T, done <-chan error, within time.Duration) {
	t.Helper()
	select {
	case err := <-done:
		t.Fatalf("Await returned %v early", err)
	case <-time.After(within):
	}
}

func expectReturn(t *testing.T, done <-chan error, within time.Duration) error {
	t.Helper()
	select {
	case err := <-done:
		return err
	case <-time.After(within):
		t.Fatalf("Await did not return within %s", within)
		return nil
	}
}

func TestAwaitReturnsAtOnceForThreadsWrittenBeforeTheQuietWindow(t *testing.T) {
	service := NewService(NewStore(filepath.Join(t.TempDir(), "feedback")))
	stored := userThread(t, service, "")
	service.now = func() time.Time { return stored.UpdatedAt.Add(time.Minute) }
	if err := expectReturn(t, awaitAsync(t.Context(), service, "main", "", 10*time.Second), time.Second); err != nil {
		t.Fatal(err)
	}
}

func TestAwaitFinishesTheQuietWindowAfterARecentWrite(t *testing.T) {
	service := NewService(NewStore(filepath.Join(t.TempDir(), "feedback")))
	userThread(t, service, "")
	start := time.Now()
	if err := expectReturn(t, awaitAsync(t.Context(), service, "main", "", 200*time.Millisecond), 2*time.Second); err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed < 150*time.Millisecond {
		t.Fatalf("returned after %s, inside the quiet window", elapsed)
	}
}

func TestAwaitWaitsForABranchWithoutFeedbackAndRestartsQuietOnEachWrite(t *testing.T) {
	service := NewService(NewStore(filepath.Join(t.TempDir(), "feedback")))
	quiet := 300 * time.Millisecond
	done := awaitAsync(t.Context(), service, "main", "", quiet)
	expectPending(t, done, 50*time.Millisecond)

	first := userThread(t, service, "")
	expectPending(t, done, quiet/2)
	userThread(t, service, first.ID)
	// The second write restarts the window: still waiting past the first's.
	expectPending(t, done, quiet*2/3)
	if err := expectReturn(t, done, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	stored, err := service.Get("r", first.ID)
	if err != nil || len(stored.Threads) != 2 {
		t.Fatalf("Get = %d threads, %v; want both", len(stored.Threads), err)
	}
}

func TestAwaitIgnoresThreadsAwaitingTheUser(t *testing.T) {
	service := NewService(NewStore(filepath.Join(t.TempDir(), "feedback")))
	stored := userThread(t, service, "")
	if _, _, err := service.AddMessage("r", stored.ID, "/p", NewMessage{Thread: 1, Author: AuthorAgent, Body: "done", Status: StatusResolved}); err != nil {
		t.Fatal(err)
	}
	done := awaitAsync(t.Context(), service, "", stored.ID, 0)
	expectPending(t, done, 50*time.Millisecond)
	if _, _, err := service.AddMessage("r", stored.ID, "/p", NewMessage{Thread: 1, Author: AuthorUser, Body: "not quite"}); err != nil {
		t.Fatal(err)
	}
	if err := expectReturn(t, done, time.Second); err != nil {
		t.Fatal(err)
	}
}

func TestAwaitEndsWithItsContextOrItsFeedback(t *testing.T) {
	service := NewService(NewStore(filepath.Join(t.TempDir(), "feedback")))
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Millisecond)
	defer cancel()
	if err := expectReturn(t, awaitAsync(ctx, service, "main", "", 0), time.Second); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Await = %v; want the deadline", err)
	}

	stored := userThread(t, service, "")
	if _, _, err := service.AddMessage("r", stored.ID, "/p", NewMessage{Thread: 1, Author: AuthorAgent, Body: "?"}); err != nil {
		t.Fatal(err)
	}
	done := awaitAsync(t.Context(), service, "", stored.ID, 0)
	expectPending(t, done, 30*time.Millisecond)
	if err := service.Delete("r", stored.ID); err != nil {
		t.Fatal(err)
	}
	if err := expectReturn(t, done, time.Second); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Await = %v; want ErrNotFound", err)
	}
}
