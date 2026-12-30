# 0199: Zero Dev and release installation

- Status: Accepted
- Date: 2026-12-04
- Supersedes the tag-push release path in [0190](0190-dispatched-patch-releases.md)
- Revises development installs in [0134](0134-dev-installs-build-from-source.md)
  and macOS installation in [0101](0101-install-script-installs-cli-and-desktop.md)
- Extends installer ownership in [0118](0118-zero-name-and-collision-safe-installs.md)
  and checksum verification in [0147](0147-zero-update.md)

## Context

Trying a branch used to replace the installed Zero app and CLI. Both builds
opened the same daemon and wrote settings, feedback, and credentials under
the same identity. A different CLI filename alone could not isolate them.
Release packaging also lived largely in GitHub Actions, and pushing a tag
could publish a release independently of the manual patch-release workflow.

## Decision

### Install identity

| | Stable | Development |
| --- | --- | --- |
| Default CLI | `zero` | `zero-dev` |
| macOS app | `Zero.app` | `Zero Dev.app` |
| App links | `zero://` | `zero-dev://` |
| Launcher icon | Graphite tile | Cobalt tile with a white Z |
| Uninstall | `scripts/uninstall.sh` | `scripts/uninstall.sh --dev` |

Builds carry their identity through the CLI, desktop app, bundled daemon,
and sandbox CLI. Each installation owns its launcher, app instance, daemon
socket, install record, and user storage. This includes settings, WebKit page
state, served roots, feedback, walkthroughs, connection credentials, caches,
and logs. A copied app link selects its app. An agent command for a project's
feedback selects the CLI on the machine that serves the project.
`/api/projects` supplies the optional `cliName` for these commands. Its
absence means `zero`, preserving behavior with older servers. In a dev
sandbox the command runs at `/tmp/.zero-dev/zero-dev`. The HTML shell identifies
its installation before the frontend reads browser storage. Dev settings and
tabs have separate keys even when the two servers reuse one localhost port.

Zero Dev starts fresh. Data and ownership records from all earlier installs,
including development builds installed as Zero, belong to stable Zero.
Updating either app stops that installation's daemon. Removing its owned
files keeps its user data.

`install-dev.sh` builds the requested origin branch (default `main`) or a
commit reachable from an origin branch using that commit's mise tasks on the
user's machine. The ref must produce isolated Zero Dev artifacts. An older
ref that produces stable artifacts is refused before installation.

### Release and signing

Local builds and Actions use `mise run release:next`, `mise run release`,
and `mise run release:verify` for version selection, packaging, and asset
verification. Only a manual dispatch of Release on `main` publishes. The
active major/minor series comes from `.release-version`. A verified release
publishes four CLI archives, four desktop packages, and `checksums.txt`
under the established names and publishes the matching amd64/arm64 image as
`ghcr.io/flexdinesh/zero:<version>` and `:latest`. A repeat dispatch for
a published commit preserves the existing release.

The stable installer downloads from the latest release and checks the archive
against its published checksum. On macOS it unpacks the app into staging and
ad-hoc signs the outer bundle on that Mac. A bundle with an existing Team
signature must pass verification and keeps its signature. Strict verification
must succeed before replacing either the CLI or the app. The installer
fingerprints the signed installation for subsequent ownership checks.
`zero update` uses the release's installer and follows the same path.

## Consequences

A contributor can run stable and dev at the same time, including against the
same checkout. Agents working in Zero Dev use `zero-dev feedback` or
`zero-dev mcp` to reach the dev feedback store. Switching installations
does not move review history or saved credentials.

Installing the macOS release requires no Apple account or signing certificate.
Local ad-hoc signing does not confer Developer ID or notarization.
