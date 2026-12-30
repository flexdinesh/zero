# 0214: `zero bench` and the landing's speed section

- Status: Accepted
- Date: 2026-12-29
- Supersedes: [0213](0213-lean-readme-docs-and-landing.md)'s speed section and
  figures
- Extends: [0191](0191-open-nothing-implicitly.md)

## Context

The landing said "Starts in 8 ms" over a paragraph holding three more numbers.
Nothing gave the numbers scale, nothing said why Zero is fast, and a reader
could not check them: they came from an unpublished script. Other tools show
speed as a fact row, a chart against rivals, or a command to run. A chart
against rivals is hard to make fair, since editors do more, and goes stale.

## Decision

**`zero bench <path>` measures Zero.** It launches a fresh
`zero browser <path> --no-open` on a free loopback port, once to warm up and
then `--runs` times (10; 1 to 100), and stops each. Every launch times three
requests in order: the page (launch to first response), the file tree, and the
uncommitted changes (repositories only). Then it reads the server's resident
memory, from `/proc` or `ps`. It prints medians with the fastest and slowest,
or `--json`.

- It runs the server people run, not an in-process one, so process start counts.
- It opens nothing and touches no running server or daemon.
- It needs a path, like `zero browser` (0191).
- It measures the server only, and says so: the window or browser is extra.

**The speed section compares Zero with itself.** Two repositories, Zero's and
one nine times its size (Go's), start in the same 6 ms, and memory goes from 27
to 44 MB. Bars show that, and the command's output sits beside them. The
output includes the file tree and changes, which do grow with the repository.
No other tool is named.

**The section says why.** The agent writes the code, so Zero has no
extensions, autocomplete, debugger, or terminal to load. It does not claim
Zero only reads: it edits (0196) and commits (0209).

## Consequences

- A folder named `bench` in the current directory opens as `zero ./bench`.
- Figures were taken on an Apple M5 on macOS 27, on battery, from Zero's
  repository just before this change and golang/go at `d8a24c1c`. Take new
  ones with `zero bench` on the same two repositories, and change `Speed.tsx` and `/docs/limits#speed`
  together.
- If Zero gains something the section says it lacks, change the copy with it.
- The site deploys from `main`, so a release with `zero bench` should follow
  this change closely.
