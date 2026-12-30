# 0220: Release hardening

- Status: Accepted
- Date: 2026-12-30
- Extends: [0199](0199-zero-dev-and-release-installation.md)'s releases and
  installers, and [0098](0098-remote-connections.md)'s `zero connect`

## Context

The project moves to a new repository of the same name with one commit, no
tags, and no releases. Release numbers come from tags, so the 0.2 series would
restart at 0.2.0, below the installed 0.2.6, and `zero update` would never offer
it.

Before that move, a review of what users run and trust found: workflows used
movable action tags; nothing tied a download to the workflow that built it; an
install script cut off in transit could run its first half; `zero connect` took
a password only as an argument, which shell history and `ps` show; and Go,
x/net, and the docs site's dependencies had known vulnerabilities.

## Decision

- **The series is 0.3.** Release selection needs no other change: a repository
  without tags starts its series at patch zero.
- **Actions are pinned to full commit SHAs**, with the version in a comment.
  Updates are by hand. Checks stay local, so there is no update bot.
- **Releases carry GitHub build provenance.** The publish job attests every
  file before it creates the release, so none is public without it. The image
  job attests the digest it pushed. Only those two jobs may sign. Attestations
  stay in GitHub's store and are not pushed to the registry, which would need a
  second login. The installers do not verify them, because that needs the
  GitHub CLI; they still verify checksums.
- **Installers run from the last line.** `install.sh`, `install-dev.sh`, and
  `uninstall.sh` keep all work in `main`, and `{ main "$@"; }` is a syntax error
  until its last byte arrives.
- **`zero connect -` reads the string from standard input**, up to 64 KiB, and
  refuses a terminal. The string gets the same checks as the argument.
- **Go 1.26.12 for the CLI, 1.27.5 for the desktop app, x/net v0.64.0.**
- **pnpm overrides** hold `parse5`, `toml`, and `undici` at fixed versions that
  Vocs 2.10.3's dependencies do not ask for yet. Other advisories were fixed
  within their ranges.

## Consequences

- The new repository needs write access to the existing GHCR package before its
  first release, and must be public ([releases](../release.md#first-release-in-a-new-repository)).
- Releases up to 0.2.6 have no attestations.
- Upgrading Vocs should drop the overrides it no longer needs.
