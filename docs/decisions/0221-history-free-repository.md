# 0221: A repository without the old history

- Status: Accepted
- Date: 2026-12-30
- Extends: [0110](0110-compose-validation-runner.md) (checks run locally)

## Context

Zero is becoming an open source project that strangers read and run. Its records
and reports named commits, pull requests, run IDs, and paths on one machine,
which mean nothing to them and nothing at all without the old history.

## Decision

- **Start from one commit.** The final tree is pushed as a single commit to a
  new `flexdinesh/zero`. The old repository is renamed `zero-archive`. Its
  commits, pull requests, and tags are not carried over.
- **The tree stands alone.** Files don't refer to this repository's commits or
  pull requests from before the restart. Point to a decision record instead.
  Records keep their text and old product names; only dead references were
  reworded.
- **Issues, not pull requests.** Anyone can open an issue or fork under MIT.
  Outside pull requests are not accepted. `CONTRIBUTING.md` and `SECURITY.md`
  say so and say how to report.
- **Checks stay local.** `mise run check:pr` runs on the contributor's machine
  (0110). No hosted check gates a change. Releases still run in Actions.
- **One performance page.** `docs/performance.md` replaces five profiling
  reports. It keeps how to measure, the main results, and the limits.
- **One number per record.** Two records were 0154. The row state one is now
  [0222](0222-row-state-paint-clears-scrollbar-lane.md).

## Consequences

- `git blame` and `git log` start at the restart. Decision records are the only
  account of what came before.
- Existing clones, dev installs, and links to old commits or pull requests don't
  work against the new repository.
- The issue forms leave blank issues on: Report a Problem (0152) opens a new
  issue with its body filled in, which needs them.
