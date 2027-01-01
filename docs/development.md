# Development

## Setup

| Need | Details |
| --- | --- |
| Platform | macOS on Apple silicon, or Linux on amd64 or arm64. Not Intel Macs: pnpm ships no binary for them. |
| [mise](https://mise.jdx.dev) 2026.10.18 or later | Installs Go, Node, and pnpm at the locked versions |
| Git | |
| Docker with Compose and buildx | Tests and `check:pr`. Not needed to build or run Zero. |
| WebKitGTK 4.1 | Desktop app on Linux only |

```sh
mise trust && mise install && mise run setup   # once per clone; mise 2026.10.18+
mise tasks                                     # list every task
```

## Install a branch or commit

Install **Zero Dev** to try a published branch or commit alongside stable
Zero. `zero-dev .` opens Zero Dev, identified by a lime tile with a DEV
band, and by a lime favicon in browsers. `zero .` opens stable Zero. Each has its own daemon, settings, credentials,
feedback, walkthroughs, and desktop page state. Data from older development
installs that used `zero` belongs to stable Zero. If your `zero --version`
still reports a dev build, rerun the [stable installer](../README.md#quick-start)
to put the released CLI and app back over that owned installation. Zero Dev
starts fresh.

```sh
# Latest main
curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install-dev.sh | sh
# Named origin branch
curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install-dev.sh | sh -s -- --ref feat/x
# Commit on an origin branch
curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install-dev.sh | sh -s -- --ref 1a2b3c4d

zero-dev --version
zero-dev .
zero-dev feedback show
```

The installer needs Git, mise, and jq. It clones
`github.com/flexdinesh/zero` into a temporary directory and builds the selected
commit with that ref's own `mise run dist` and locked tools. It accepts an
origin branch or a 7 to 40 digit hexadecimal commit ID reachable from one.
Tags, fork-only commits, and local edits are outside that selection. A ref
that predates isolated Zero Dev packaging is refused before installation.
Use a newer ref or build the old checkout manually.

Supported hosts are Linux amd64/arm64 and macOS arm64. The first build
downloads tools. Later builds reuse mise, Go, and pnpm caches. The script
installs both the CLI and the desktop app. When Docker runs it also builds
`zero-dev:<version>` for `zero-dev attach`. Branch versions have the form
`0.0.0-dev.<branch>` and commit versions `0.0.0-dev.g<sha12>`.
The version output includes the source commit and date.

If the default name is occupied, the installer offers `zero-dev-cli` when
available. Use `--name NAME` to choose an unused command explicitly. The
installer remembers the choice for dev updates and uninstall.

Quit Zero Dev and rerun the dev installer to update, using the same `--ref`
to follow a branch. Its next launch starts the updated dev daemon. Use
`zero-dev mcp config` for agents reviewing work in Zero Dev. A copied
`zero-dev://` link opens the dev app.

To remove the development installation and keep its user data:

```sh
curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/uninstall.sh | sh -s -- --dev
```

## Build from your working tree

These commands build a CLI from local edits. Ordinary unstamped binaries use
stable Zero's storage and daemon. For the isolated installed profile, use the
Zero Dev installer above.

```sh
mise run install                                                  # go install to $(go env GOBIN) (mise's Go bin; on PATH in mise shells)
mise run build:web && go build -o ./bin/zero ./apps/zero      # local binary in ./bin
./bin/zero .                                                    # run it (--version prints zero dev)
```

## Browser

```sh
mise run dev                  # Go :8080 + Vite :5173; serves testdata/markdown and .dev/git-fixture
mise run dev:server           # Go only
mise run dev:web              # Vite only, against the Go server
mise run dev:mock             # Vite with testdata/api fixtures, no Go; /__ui is the primitive gallery
mise run dev:walkthroughs     # republish sample walkthroughs
./bin/zero browser ~/code/foo   # local binary against any folder
```

Ports: copy `.env.example` to `.env`, set `ZERO_DEV_SERVER_PORT` and `ZERO_DEV_WEB_PORT`.

## Desktop app

User docs: [desktop app](../apps/site/src/pages/docs/getting-started.mdx#desktop-app); decisions 0094, 0095. The window is the daemon's web app in the OS web view. Linux needs WebKitGTK 4.1 (Debian: `libwebkit2gtk-4.1-0`). `apps/desktop` needs Go 1.27 (`GOTOOLCHAIN` downloads it).

```sh
mise run dev:desktop                                 # build, then run against a private daemon, roots, and page state under .dev/desktop
.dev/desktop/zero daemon stop --socket $PWD/.dev/desktop/daemon.sock   # stop its daemon
mise run test:desktop                                # unit tests
mise run test:desktop:e2e                            # built app (-tags e2e) under Xvfb in a container
mise run test:desktop:extended                       # desktop resource measurements
```

## Remote

```sh
ssh host 'zero ~/code/foo'                    # no-UI host: prints web: and desktop: links
zero browser --host 0.0.0.0 --no-open .       # simulate a view-only server locally
```

## Docs site

```sh
mise run dev:site                               # Vocs dev server
pnpm build:site                                 # static build to apps/site/dist/public
pnpm --filter @zero/site preview              # preview the build
```

## Test

```sh
mise run test:go              # Go
mise run test:race            # Go with race detector
mise run test:web             # frontend
mise run test:browser -- tests/browser/<spec>.ts   # browser (omit spec for all)
mise run test:browser:webkit -- tests/browser/<spec>.ts   # WebKit (opt-in)
mise run test:browser:extended # large-diff stress (opt-in)
mise run test:desktop         # desktop app unit tests
mise run test:desktop:e2e     # built desktop app under Xvfb
mise run test:release         # install scripts and release tooling
mise run typecheck            # TypeScript
mise run lint                 # oxlint and stylelint
mise run fmt:check && mise run tidy:check
mise run contracts:generate && mise run contracts:check   # after pkg/contract edits
```

## Before a PR

```sh
mise run check:pr             # correctness of committed HEAD (--force reruns)
mise run check:status         # right before push; HEAD must match
mise run check:extended       # performance/resources/compatibility when relevant
mise run check:full           # explicitly run both suites
mise run check:prune          # prune old artifacts
```

Details: [validation](validation.md). Measuring speed and memory:
[performance](performance.md). Adding file types: `AGENTS.md`, "Adding Languages and File Types".

## Package

`mise run release` builds stable release assets. For the version selection,
verification, and publishing commands, see the [release guide](release.md).
