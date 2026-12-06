# 0205: A launch link is the first window

- Status: Accepted
- Date: 2026-12-06
- Extends: [0098](0098-remote-connections.md), [0128](0128-sandbox-connections-in-the-desktop-app.md), [0152](0152-persistent-logs-and-problem-reports.md)

## Context

On macOS a `zero://` link that launches the app (`zero connect`,
`zero attach`, `zero [path]`) arrives as an Apple Event, not an argument.
The event handler started a goroutine that read `connections.json` before
asking for the first window, while the ready handler started another that
opened the first window on the local start page. The ready goroutine
usually won: the app opened an empty local window ("Choose a project") and
then the link's connection window beside it. Closing the connection window
left the stray one. A local link loaded into the same window, after
flashing the start page.

## Decision

- **A link that launches the app is its first window.** The local window
  opens on its own only when nothing asked for a page.
- **Claim on the main thread.** The macOS link handler claims the first
  window synchronously (`firstPage.claim`), doing no parsing or disk work.
  The first-window goroutine resolves the claimed link (`linkPage`: parse,
  saved-connection check, the existing notices) and opens its page; a link
  it refuses opens the start page. The latest of a claimed link and a
  requested page wins, as before. A claim never waits: the first-window
  goroutine holds the lock while creating the window, which waits for the
  main thread, so a claim that finds the lock taken loads the link as any
  later link does.
- **Ordering assumption.** AppKit delivers a launch URL
  (`application:openURLs:`) after `applicationWillFinishLaunching:` and
  before `applicationDidFinishLaunching:`, which is when mygo runs
  `WhenReady`. Both run on the main thread, so the claim precedes the first
  window.
- **Evidence.** With `ZERO_LOG=debug`, `desktop.log` records whether a link
  claimed the first window or came once it was opening, and where the first page
  came from. It names the connection only, never the link's path or query.

## Consequences

- If AppKit delivers a launch URL after the app is ready, the old two
  windows return; the debug lines show it.
- Linux and Windows are unchanged: a launch link is an argument, which
  `startURL` already opens as the first page.
- Opening a local window when none is open stays deliberate for notice
  clicks, Report a Problem, and Open Folder.

## Rejected

- **Close the untouched local window when another connection's link
  opens.** Covers a late URL too, but closes a window the user may have
  opened on purpose and still flashes it.
- **Delay the first window by a grace period.** Slows every launch and
  still guesses.
