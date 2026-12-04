# 0198: Agents wait for feedback

- Status: Accepted
- Date: 2026-12-04
- Supersedes in part: [0187](0187-name-the-machine-agents-run-on.md)
  (its considered "No paste: `zero feedback wait`", left for later)
- Extends: [0120](0120-review-feedback-threads.md), [0189](0189-stdio-mcp-server.md)

## Context

Every review round needs the user to paste a prompt into the agent: the
agent answers the threads it was given and ends its turn, and nothing tells
it the user wrote more. 0187 considered a `wait` command and left it, for
two reasons: it needed a send step so the agent would not wake on the first
of several comments, and agents whose shells cap a command's time would have
to loop on it.

## Decision

- **`zero feedback wait [id]`** blocks until threads await the agent, then
  prints exactly what `zero feedback show` prints (`--all`, `--json`,
  `--project`, and the same ID and project resolution). The project's
  repository key and branch are fixed when it starts; a branch without
  feedback is waited on until some is created. An unknown ID fails as `show`
  does.
- **A quiet window instead of a send step.** Once threads await the agent,
  `wait` returns only after no write has touched that feedback for
  `--quiet` (default 10 s; 0 returns at once), so a review written as
  several comments arrives together. Threads that already await when it
  starts return at once if the last write is older than the window;
  otherwise it waits out the rest. Comments stay live as posted: no draft,
  no new thread state, no UI control.
- **Timeouts the agent loops on.** `--timeout` (default 9 minutes, under
  the 10 minute cap agents' shells put on one command; 0 for no limit) ends
  the wait. With nothing awaiting the agent it prints `Nothing yet` and the
  command to wait again, or show's JSON with no threads, and exits 2; errors
  exit 1. Threads awaiting when the timeout cuts the quiet window are
  printed and exit 0. `cmd.ExitError` carries the status to `main`.
- **MCP `feedback_wait`** takes show's arguments plus `timeout` (seconds,
  default 50, 1 to 600) and `quiet` (seconds, default 10). Most clients end
  a tool call after 60 s (the MCP SDKs' default request timeout, Codex's
  `tool_timeout_sec`), so the default stays under it; the description says
  so. A timeout is a normal result, `Nothing yet` with the feedback and no
  threads. Cancellation ends it through the request's context.
- **Polling, no server.** `feedback.Service.Await` reads the store every
  second through `Store.List`, which stats the repository's files (at most
  200) and decodes only changed ones; a write is a changed `UpdatedAt`.
  It needs no daemon, works where fsnotify does not (overlay file systems,
  a repository directory that does not exist yet), holds constant memory,
  and stops with its context. `app.Feedback.Wait` resolves the key and
  branch as `Get` does.
- **Prompts.** Copy Prompt gains one line: after each round of replies, run
  `zero feedback wait <id>` (allow it 10 minutes or pass `--timeout 2m`;
  exit 2 means run it again), and keep going until the user stops it. The
  `zero-feedback` skill teaches the loop: wait, fix, reply, wait again;
  leave questions open. No UI changes.

## Considered

- **fsnotify on the store.** Lower latency, but the repository directory
  may not exist yet, watches differ by platform, and a second of latency is
  nothing beside a 10 s quiet window.
- **Wait through the daemon's control stream.** Push instead of polling,
  but `zero feedback` works with no server (0120), and the CLI writes
  without a daemon's knowledge.
- **A send step** (0187). Precise, but a new state and control the user must
  remember; the quiet window gets the batch without it.
- **MCP progress notifications** to outlast client timeouts. Only clients
  that reset their timeout on progress benefit; a short default works with
  all of them.

## Consequences

- A review loop needs one paste: the agent keeps answering until stopped.
- An agent wakes up to a second after the quiet window ends, and a reviewer
  who pauses longer than `--quiet` mid-review splits the round in two.
- Exit 2 is new for zero; agents that treat any non-zero status as failure
  must read the `Nothing yet` text the prompt and skill describe.
- An agent whose shell caps commands below 9 minutes must pass `--timeout`.
