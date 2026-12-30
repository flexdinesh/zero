# 0216: Lift the app screenshot off the page

- Status: Accepted
- Date: 2026-12-30
- Amends: [0213](0213-lean-readme-docs-and-landing.md)'s flat screenshot

## Context

The landing takes the app's ground (`#f4f5f7`, `#1d2026`), and the app draws its
rail, tabs, and status bar on that same ground (0210). The screenshot's edges
were therefore the page's own color behind a faint line, and the window
dissolved into the landing. The docs introduction had the same faint edge.

## Decision

**The screenshot gets a firmer edge and a soft shadow**, in both themes, on the
landing and the docs introduction. The shadow is smaller on phones. It is the
site's only shadow outside the docs overlays.

Plates behind the window were mocked and not chosen: a flat accent wash, a dot
grid, a diagonal hatch, the mark enlarged, and a gradient. Each costs width or
adds a second thing to look at beside a dense screenshot.

## Consequences

- The screenshot keeps the full column width, and the images do not change.
- In dark, a shadow on a dark ground shows little, so the edge does most of the
  work.
