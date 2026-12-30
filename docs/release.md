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
`.release-version` in a commit to start a new major or minor series. Tags are
the only memory of past versions: in a repository without them, the series must
be above every version already installed, or `zero update` offers nothing.

`release` builds committed `HEAD` in a temporary checkout, embeds the web
frontend and the third-party notices, and writes the packages and `checksums.txt` to
`.dev/release/v<version>/`. `release:verify` checks the release directory
against the expected names and SHA-256 checksums. It checks each package's
architecture, its license and third-party notices, and compares the bundled
CLI with its standalone binary. It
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
3. After verification, the run waits for [approval](#approval). Approve it on
   the run's page under **Review deployments**.
4. The workflow then publishes the assets on a GitHub Release, marks it latest,
   and publishes the amd64/arm64 image to
   `ghcr.io/flexdinesh/zero:<version>` and `ghcr.io/flexdinesh/zero:latest`.
   Publishing uses the workflow's `GITHUB_TOKEN`. It also signs a
   [provenance attestation](#provenance) for each asset and the image.
5. Read the run's summary page. It names the outcome and tag, the commit, and
   its full commit message, including when nothing new was released.

Re-running a published commit preserves its release assets. To ship a fix,
merge the fix to `main` and dispatch the next patch release.

### Approval

The `publish` job runs in the `release` environment and waits for a reviewer
before it gets its write token. The image is pushed only after it, so one
approval covers both. The gate is a repository setting: the environment needs a
required reviewer and only `main` as a deployment branch. Without it, GitHub
creates the environment unprotected and publishes with no approval. Leave
"Prevent self-review" off while there is one maintainer.

Approve within 30 days, before the built files expire and GitHub fails the run.
A waiting run holds back the next one; reject it to drop the release.

## Assets

Each GitHub Release contains eight packages plus `checksums.txt`.
`<version>` is the tag without its leading `v`.

| Platform | CLI archive | Desktop package |
| --- | --- | --- |
| Linux, amd64 or arm64 | `zero_<version>_linux_<arch>.tar.gz` | `zero-app_<version>_linux_<arch>.tar.gz` |
| macOS, amd64 or arm64 | `zero_<version>_darwin_<arch>.tar.gz` | `zero-app_<version>_darwin_<arch>.zip` |

The CLI archive contains `zero`, README, `LICENSE`, and
`THIRD_PARTY_NOTICES.txt`. The desktop package includes its own CLI at
`bin/zero` on Linux or `Contents/Resources/bin/zero` inside `Zero.app`, and
the same two files beside the Linux app or in `Contents/Resources`. The
container image has them in `/usr/share/doc/zero/`. Installed binaries embed the web UI. Linux desktop users
need WebKitGTK 4.1.

### Third-party notices

`tools/notices` writes them from what is linked and bundled, and fails the
build on a missing license text or a license outside its allowlist
([decision 0219](decisions/0219-third-party-notices.md)). `mise run notices`
runs it alone. When a new dependency fails it:

- No license text: add the upstream text to `tools/notices/texts/` and name it
  in `tools/notices/copied.go`.
- A license it does not know or allow: read the terms, then add it to
  `tools/notices/licenses.go` or drop the dependency.
- Code copied or ported by hand: add an entry to `copiedWorks` in
  `tools/notices/copied.go` and a header in the source file.

## Provenance

`release.yml` attests every published file before it creates the release, and
the image by the digest it pushed. GitHub stores the attestations; a run that
publishes nothing attests no assets. Check one with the GitHub CLI:

```sh
gh attestation verify zero_<version>_linux_amd64.tar.gz --repo flexdinesh/zero
gh attestation verify oci://ghcr.io/flexdinesh/zero:<version> --repo flexdinesh/zero
```

Workflows pin each action to a full commit SHA with its version in a comment.
To update one, resolve the new tag to its commit and change both.

## First release in a new repository

- The repository must be public: GitHub stores attestations for a personal
  account's public repositories only.
- An image package that an earlier repository created refuses the new one's
  `GITHUB_TOKEN`. In the package's settings, under **Manage Actions access**, add
  the new repository with the **Write** role before the first release.
- Environments do not carry over. Create `release` with its reviewer before the
  first release ([approval](#approval)).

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
Everything they change is in `main`, called on the last line, so a download cut off
at any byte runs nothing.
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
fails on dead internal links, then `check:output` checks head tags, headings,
redirects, and cache rules in the built files (decision 0223). `not_found_handling` serves `404.html` for unknown
paths.
