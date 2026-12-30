# Architecture

One page on how Zero fits together. [AGENTS.md](../AGENTS.md) has the exact
boundaries and key files for every package; the
[decision records](decisions/README.md) say why.

## The product

Zero is a Go server with the web app embedded in it. Everything ships as one
binary, `zero`. The desktop app is a native window around the same web app and
bundles the same binary.

```text
desktop app ──┐ Unix socket                    ┌─ files, git, language servers
other machine ┼─ TLS or Tailscale ──► server ──┤
container ────┤ stdio over docker exec         └─ walkthroughs, feedback stores
browser ──────┘ localhost HTTP                              ▲
                                       agents: CLI or MCP ──┘
```

## Parts

| Path | What it is |
| --- | --- |
| `apps/zero/` | The CLI and server (Go) |
| `apps/web/` | The web app (React, Vite), built into the binary |
| `apps/desktop/` | The desktop app: its own Go module, using mygo and the OS web view |
| `apps/site/` | The docs site. Not part of the product. |
| `packages/contracts/` | TypeScript types and guards generated from Go. Never edited. |
| `tools/` | Validation, release selection, and contract generation: a separate Go module |
| `testdata/`, `tests/` | Shared fixtures; browser and script tests |

### Inside the server

A request passes through three layers:

1. **Transport.** `internal/web` maps HTTP to operations: routes, the `Host`
   check, CSP, event streams, raw bytes. It owns no domain.
2. **Application.** `internal/app` holds every domain: projects, documents,
   editing, live events, Source Control, committing, navigation, metrics,
   diagnostics, walkthroughs, and feedback. It takes and returns
   `pkg/contract` types and knows no `net/http` (decision 0080).
3. **Capabilities.** Small packages that know one thing each.

| Packages in `apps/zero/internal/` | Own |
| --- | --- |
| `files`, `projects`, `identity` | Scans, safe paths and writes; served roots, repositories, worktrees; repository identity |
| `document`, `diff` | File types, previews, formatting, size limits; line diffs |
| `git`, `gitwrite` | Reads through go-git; writes through the `git` binary, and nowhere else |
| `lsp` | Language servers: start on demand, stop when idle |
| `watch` | Live updates: file watching with a polling fallback |
| `walkthrough`, `feedback` | Models, validation, and on-disk stores shared with the CLI and MCP |
| `runtime`, `daemon` | HTTP server and shutdown; the per-user daemon, its socket, control API, and saved roots |
| `remote`, `tailscale` | TLS identity and token auth; `tailscale serve` |
| `sandbox`, `attach`, `stdio` | Install into a container and speak HTTP/2 over a pipe |
| `mcp` | Agent tools over MCP on stdio |
| `control`, `browser`, `desktopapp`, `selfupdate`, `version` | Running processes, opening things, updates |

`apps/zero/cmd` composes these into commands. `apps/zero/pkg` is what other
modules may import: `contract` (transport shapes), `client` (Go client),
`connection` (saved connections), `logfile`, and `buildidentity`.

## How it runs

- **`zero <path>`** opens the desktop app through the daemon: one background
  process per user and installation, on a private Unix socket, gone after 30
  idle minutes (decisions 0061, 0068).
- **`zero browser <path>`** serves on localhost from its own process.
- **`--remote` and `--tailscale`** make the daemon answer other machines, one
  way at a time (decisions 0098, 0126).
- **`zero attach`** runs `zero` inside a container and talks to it over
  `docker exec` (decision 0127).

The desktop app gives each connection its own window and proxies the page's
requests to that connection. It reads no project files itself.

An open page holds an event stream, which is a lease on its project: the server
watches only projects someone is looking at. The desktop app's notifications
hold a lighter lease, git state only, on the projects they follow (decisions
0050, 0066).

## Trust boundaries

- **Served folders.** The scan lists files to a budget; reads don't depend on
  it. Every path is checked against its root instead: no symlinks, no way out,
  never `.git`, `node_modules`, or `vendor` (decisions 0060, 0206). Source
  Control checks paths against the change set.
- **Writes.** Saving, staging, and committing are refused with `--read-only`
  (decisions 0196, 0209). An unauthenticated `--host` is view only: it refuses
  every write, comments and walkthroughs included (decision 0218).
- **Project code.** Language servers can run code from the project, so the web
  app asks once per project before it starts them (decision 0218).
- **The network.** Localhost by default. The `Host` check blocks DNS rebinding.
  The daemon's socket is `0600` in a `0700` directory, and `/_daemon/*` control
  requests never reach the web app or come from a page.
- **Other machines.** `--remote` is pinned TLS and a token. `--tailscale` relies
  on the tailnet's access rules.

User-facing details: [Security](../apps/site/src/pages/docs/security.mdx).

## Contracts

```text
apps/zero/pkg/contract ─► tools/contracts ─► packages/contracts ─► apps/web
```

Go structs define every JSON shape. The generated guards check responses in the
browser, and a check fails when the committed output is stale. A few Go-only
shapes, such as stream events, have hand-written guards.

## Building and testing

Vite writes to `apps/zero/internal/web/dist`, which Go embeds; it is never
committed. Tests run in Docker on the contributor's machine
([validation](validation.md)). Releases come from a manual workflow
([release](release.md)). Setup and commands are in
[development](development.md).

## Growth rules

1. Organize Go around capabilities before adding layers.
2. Shapes go in `pkg/contract`, operations in `internal/app`; transports only
   adapt them.
3. File types, language servers, and themes are data in one list, not switches
   spread around the code.
4. Add a module or shared package only for a second consumer.
