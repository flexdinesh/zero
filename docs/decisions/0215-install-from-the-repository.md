# 0215: Install from the repository

- Status: Accepted
- Date: 2026-12-29
- Supersedes: [0213](0213-lean-readme-docs-and-landing.md)'s
  `zero.hoplabs.dev/install.sh` redirect

## Context

0213 put the install script behind a redirect on the docs domain so the command
fits on one line. The repository is public, so the redirect only added a second
host that must be up and trusted, and hid where the script comes from.

## Decision

**Every install command names the script in the repository:**
`https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh`.
The README, the docs, the landing, and the demos now match the app, the CLI,
and `zero update`. The docs site serves no install script and no redirect to
one.

## Consequences

- `zero.hoplabs.dev/install.sh` is a 404 once the site deploys. Commands copied
  while the redirect existed (from 2026-12-27) stop working.
- The command is longer and can wrap on narrow screens.
