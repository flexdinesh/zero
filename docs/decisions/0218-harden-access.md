# 0218: Trust before language servers, and view only without authentication

- Status: Accepted
- Date: 2026-12-30
- Amends: [0018](0018-lsp-only-navigation.md) (language servers on by default,
  project-local lookup), [0047](0047-walkthroughs.md) and
  [0120](0120-review-feedback-threads.md) (who may write),
  [0061](0061-daemon-roots-and-leases.md) (dialing the socket),
  [0184](0184-browser-view-and-in-page-comments.md) (which window changes
  experimental features), [0196](0196-file-editing.md) (`--host`)

## Context

A security review found places where opening someone else's repository, or
serving without a password, did more than the user asked for:

- Go to Definition ran `node_modules/.bin/gopls` from the repository, or from
  any folder above it, and language servers were on by default. A repository
  could plant a program that F12 ran.
- `.git` was hidden by its exact name. macOS disks ignore case, so
  `.GIT/config` was served and could be saved, and Git config can name
  programs to run.
- `zero browser --host IP` refused edits but took feedback and walkthroughs
  from anyone.
- A published walkthrough opened `http://<Host header>/view` in the owner's
  browser, and the publisher chooses that header.
- Clients dialed the daemon's socket without checking who made its folder. On
  Linux without `XDG_RUNTIME_DIR` it is in `/tmp`, where another user can make
  it first and answer.
- Another site could frame zero's pages.
- A remote server's page could change the desktop app's experimental features.

## Decision

### Language servers

- **Only npm servers are looked up in the project**, in the project root's own
  `node_modules`: those with an npm package, and native TypeScript. Nothing
  above the root is read. Every other server comes from `PATH`.
- **Each project is trusted once.** Even an installed server can run code from
  the project it opens (build scripts, plugins, configured toolchains). The
  setting is Ask (default), Off, or On. With Ask, the first navigation asks
  "Language servers can run code from this project." Trust remembers the
  project and continues; Not now does nothing, and the next navigation asks
  again. The status panel says a project is not trusted and offers Trust.
- Trust is kept in the browser with the project's workspace memory: by project
  path, per origin, at most 100 projects, dropped when the project is
  forgotten. It is the reader's choice, not the server's, like the setting.
- `X-Zero-Language-Servers: on` keeps its meaning. The page sends it only when
  the setting is On or the project is trusted.
- "On" was the default before and was never stored, so nobody chose it: every
  profile asks now. A stored "off" stays off.
- A server without authentication runs no language server, whatever the request
  says (`403`, `viewOnly`), and its status says why.

### `.git` by any name

`files.IsGit` compares names without case and without the characters HFS+
ignores, as git's `protectHFS` does, on every system. Everything that hides or
refuses `.git` by name uses it: the scan, live updates, reads, saves, images,
and paths in Git's own trees. `files.ResolveFile` also refuses a symlink that
leads into `.git`. `node_modules` and `vendor` stay exact, so a real `Vendor/`
shows.

### Without authentication, view only

- With `--host` beyond loopback, every API route that is not GET answers `403`
  `readOnly`. The check is on the route table, so a route added later is
  refused too. The one exception is the buffer diff, which writes nothing.
- `PageData.viewOnly` tells the page. It hides Comment, Reply, Resolve, and
  Delete instead of offering controls that fail.
- The CLI and `zero mcp` still write feedback and walkthroughs on that machine.
  They use no server.

### Smaller changes

- The web app names the view to open; the process that knows the server's
  address opens it. The Host header is never opened.
- Every response carries `X-Frame-Options: DENY` and
  `Cross-Origin-Resource-Policy: same-origin`, and every policy
  `frame-ancestors 'none'`. Images from the working tree get the sandbox that
  raw files and snapshots have.
- `connection.DialUnix` refuses a socket whose folder is a symlink, belongs to
  another user, or can be written by others. It creates and changes nothing.
  The CLI and the desktop app both dial through it.
- Only the local window changes experimental features. Remote and sandbox
  windows neither show the setting nor may call it.

A remote window's Browser still loads this computer's loopback pages. That is
0184's documented meaning of `localhost`, for a user who tunnels a dev server.

## Consequences

- The default Docker image runs `browser --host 0.0.0.0`, so it is view only,
  even when its port is published on loopback: the container cannot tell. To
  edit or comment, run it with `--remote --foreground`.
- Everyone is asked once per project after this update. Another browser, or a
  remote window, asks again.
- A project-local `gopls`, or a hoisted `node_modules` above the served root,
  is no longer found. Install the server on `PATH`, or open the folder that
  holds `node_modules`.
- `zero browser` on loopback still has no password. Other users of the same
  computer can reach it and edit; the docs say so.
