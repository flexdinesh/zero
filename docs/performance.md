# Performance

How to measure Zero, what past measurements showed, and what they don't prove.

## Quick numbers

`zero bench <path>` starts fresh servers and reports the median first response,
file tree, uncommitted changes, and server memory (decision
[0214](decisions/0214-zero-bench-and-the-speed-section.md)). Use it for server
changes. The published figures are on the site's
[limits page](../apps/site/src/pages/docs/limits.mdx#speed).

## Profiling harnesses

The browser harnesses drive the production build in the validation container
(Docker required) and are Chromium only. Pass one to:

```sh
mise run test:browser:extended -- tests/browser/<harness> --workers=1
```

Add the extra flags where the table lists them.

| Harness | Measures | Extra flags |
| --- | --- | --- |
| `idle-poll-performance.spec.ts` | Work caused by unchanged polling, idle and while typing | |
| `ui-state-performance.spec.ts` | Search typing, Source Control panes, review rail | |
| `preview-performance.spec.ts` | Markdown fences and Mermaid: open, resize, scroll | |
| `layout-resize-performance.spec.ts` | Sidebar, pane, and rail drags beside Source, a review, and diagrams | `--production-only` |
| `overlay-scrollbars-performance.spec.ts` | Scrollbar discovery on pointer and wheel | `--repeat-each=3` |
| `source-rendering-performance.spec.ts` | Opening, selecting, and hovering in a 10,000-line file | `--production-only` |
| `result-list-performance.spec.ts` | Search results, commits, and file lists | `--production-only` |
| `feedback-performance.spec.ts` | A review with many files and threads | `--production-only` |
| `bundle-boundaries-performance.spec.ts` | Cold load and first open of lazy views | |

`--production-only` skips the unused Vite server, which otherwise takes about
1 GiB of the container's 4 GiB. The harnesses that need it skip without it.

`hidden-ui-performance.spec.ts` runs only with `ZERO_HIDDEN_UI_PROFILE=1`, which
the container does not pass through, so the command above skips it.

Desktop memory: `mise run test:desktop:extended`.

### Reading the output

The run prints its artifact directory. The Playwright output there holds a JSON
file of samples and, for most harnesses, raw Chrome traces: open them in Chrome
DevTools Performance or Perfetto.

React timings come from a separate `react-dom/profiling` build
(`apps/web/test-fixtures/profile.config.ts`) and are kept apart from production
timings. A boundary's duration includes its descendants, so don't add nested
boundaries together. The shipped build has no instrumentation.

To compare two revisions, run the same harness on both, one after the other,
with nothing else running. Timings have no assertions: they vary with the machine.

## Results so far

Medians of five runs, in milliseconds, before and after each change. Chromium
153 in the Linux container (2 CPUs, 4 GiB), November 2026.

| Scenario | Metric | Before | After | Decision |
| --- | --- | ---: | ---: | --- |
| Search typing | Scripting | 909 | 133 | [0160](decisions/0160-feature-ui-state-ownership.md) |
| Search typing | Key to frame, p95 | 93 | 40 | 0160 |
| Source Control panes | Scripting | 544 | 160 | 0160 |
| Sidebar drag beside a 10,000-line file | Style | 27,406 | 470 | [0161](decisions/0161-resize-preview-ownership.md) |
| Sidebar drag beside a 10,000-line file | Layout | 5,591 | 4,190 | 0161 |
| Files rail drag in a 24,000-line review | Scripting | 359 | 273 | 0161 |
| Idle for 15 seconds | Scripting | 921 | 13 | [0162](decisions/0162-coherent-background-polls.md) |

Two investigations found no speedup:

- **Preview** ([0158](decisions/0158-preview-work-scheduling.md)). Moving fence
  highlighting to a worker and scheduling diagrams was not shown to be faster
  overall: several style, layout, and paint totals rose in the last capture,
  which other work on the host may have affected.
- **Scrollbar discovery** ([0140](decisions/0140-overlay-scrollbars.md)).
  Pointer and wheel callbacks stayed under 1 ms at p95 and forced no layout, so
  the controller has no cache.

## Known limits

- Dragging the sidebar beside a very large file is still not smooth: each width
  change lays the document out again.
- One Mermaid compile can't be interrupted. A long line in a fence can exceed
  the per-block markup budget.
- Captures describe headless Chromium on Linux. They say nothing certain about
  WebKitGTK, macOS web views, real displays, or field INP.
- Five runs on one fixture and one machine show a direction, not a guaranteed
  speedup. Repeated captures of the same build have differed by several times
  when the host was busy.
