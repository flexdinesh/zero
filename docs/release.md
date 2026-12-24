# Releases

Zero ships one version of its CLI, desktop app, and container image from the
same commit. GitHub Actions publishes stable versions. Contributors can build
and verify the same release assets locally. To install a branch under its own
identity, see [development](development.md#install-a-branch-or-commit).

## Build and verify locally

Install the tools pinned by mise and have Git, Bash, jq, zip, unzip, and
Python 3 on `PATH`. Fetch the tags and build the commit you want to verify:

```sh
git fetch origin --tags
mise run release:next
mise run release
mise run release:verify
```

`release:next` prints the tag for the checked-out commit. The major/minor
series comes from `.release-version`. If a series tag already names the
commit, it selects that tag. Otherwise it selects patch zero in a new series,
or one greater than the highest patch in that series. Change
`.release-version` in a commit to start a new major or minor series.

`release` builds committed `HEAD` in a temporary checkout, embeds the web
frontend, and writes the packages and `checksums.txt` to
`.dev/release/v<version>/`. `release:verify` checks the release directory
against the expected names and SHA-256 checksums. It checks each package's
architecture and compares the bundled CLI with its standalone binary. It
exercises the host's binaries and embedded web UI. On a Mac it also runs
the installer's signing step on the unpacked bundle.

For an explicit version and output directory, set `ZERO_RELEASE_VERSION`
(a stable `X.Y.Z` or `vX.Y.Z`) and `ZERO_RELEASE_OUT` to the same values for
both commands. These overrides affect local packaging and verification.
Actions selects the tag from `.release-version` and the repository tags.
Only the manual workflow publishes.

## Stable releases

1. Merge the release commit to `main`. Run `mise run check:full` on the release
   commit for correctness, stress, resource, and compatibility coverage.
2. On GitHub, choose **Actions → Release → Run workflow**, select **main**,
   and run it. The workflow selects the tag for its dispatched commit and
   uses the same release commands as a local build. A tag push does not
   trigger publication.
3. After verification, the workflow publishes the assets on a GitHub Release,
   marks it latest, and publishes the amd64/arm64 image to
   `ghcr.io/flexdinesh/zero:<version>` and `ghcr.io/flexdinesh/zero:latest`.
   Publishing uses the workflow's `GITHUB_TOKEN`.
4. Read the run's summary page. It names the outcome and tag, the commit, and
   its full commit message, including when nothing new was released.

Re-running a published commit preserves its release assets. To ship a fix,
merge the fix to `main` and dispatch the next patch release.

## Assets

Each GitHub Release contains eight packages plus `checksums.txt`.
`<version>` is the tag without its leading `v`.

| Platform | CLI archive | Desktop package |
| --- | --- | --- |
| Linux, amd64 or arm64 | `zero_<version>_linux_<arch>.tar.gz` | `zero-app_<version>_linux_<arch>.tar.gz` |
| macOS, amd64 or arm64 | `zero_<version>_darwin_<arch>.tar.gz` | `zero-app_<version>_darwin_<arch>.zip` |

The CLI archive contains `zero`, README, and license. The desktop package
includes its own CLI at `bin/zero` on Linux or `Contents/Resources/bin/zero`
inside `Zero.app`. Installed binaries embed the web UI. Linux desktop users
need WebKitGTK 4.1.

## Install and update

| Command | Effect |
| --- | --- |
| `scripts/install.sh` | Download the latest stable CLI and desktop app. Use `--cli-only` for the CLI alone. |
| `zero update` | Update an installer-owned stable installation through the latest release's installer. |
| `scripts/install-dev.sh [--ref REF]` | Build the origin branch or reachable commit on this machine with its own mise tasks. The default ref is `main`. |
| `scripts/uninstall.sh` | Remove the owned stable installation and keep its user data. |
| `scripts/uninstall.sh --dev` | Remove the owned Zero Dev installation and keep its user data. |

The stable installer verifies downloads against the release's SHA-256
checksums before unpacking. On macOS it stages `Zero.app`, signs the outer
bundle locally with `/usr/bin/codesign --force --sign -`, and verifies it
with `codesign --verify --strict`. An existing certificate signature,
including a Developer ID signature, must pass verification and is preserved.
Signing or verification failure stops installation before either the CLI or
app is replaced. The installer records the final fingerprint after signing.

Stable and dev keep separate ownership records, command names, and user
data. Both installers remember `--name NAME` for subsequent updates. See
[installation details](../apps/site/src/pages/docs/getting-started.mdx#command-name-collisions)
and [decision 0199](decisions/0199-zero-dev-and-release-installation.md).

Installer scripts share POSIX shell between `# shared:<name>:begin/end` markers.
`mise run test:release` checks these blocks, install behavior, and release tooling.

## Docs site deploy

The site (`apps/site`) deploys as plain static files through Cloudflare Workers
Static Assets and Workers Builds (decision 0103). `apps/site/wrangler.jsonc`
owns the Worker name and assets directory (`apps/site/dist/public`). Dashboard
settings:

| Setting | Value |
| --- | --- |
| Worker name | `sourcezero-docs` (must match `name` in `wrangler.jsonc`) |
| Root directory | repository root (CF reads `.node-version`, Node 26) |
| Build command | `pnpm install --frozen-lockfile --filter @zero/site... && pnpm build:site` |
| Deploy command | `npx wrangler deploy --config apps/site/wrangler.jsonc` |
| Build variables | `SKIP_DEPENDENCY_INSTALL=1`; `PNPM_VERSION=11.24.0` if the build image ignores `packageManager` |

The filtered install skips the web workspace. `pnpm build:site`
fails on dead internal links. `not_found_handling` serves `404.html` for unknown
paths.
