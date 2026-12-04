# 0201: Wrapped lines keep their blame on the line

- Status: Accepted
- Date: 2026-12-05
- Supersedes: [0173](0173-document-word-wrap.md)'s wrapped blame placement
- Extends: [0139](0139-inline-blame.md)

## Context

0173 put a wrapped line's blame below its code, in the code's column. Every
click then grew the active line by one row and pushed the lines below it
down, and the next click moved them back: layout shift while reading.

## Decision

- **Place.** In wrapped mode the active line's blame leaves the flow. It sits
  after the last character of the line's last visual line, at that line's
  top, with 0139's 2rem gap. A click never changes a line's height.
- **Room.** Its width is the room left before the row's end space; the label
  keeps 0139's 60ch cap and truncates to fit. Under 12ch of room it hides,
  still anchoring the card that the palette's “Source Control › Show Line
  Blame” opens.
- **Measure.** The page measures only the active row: the last text box of
  its code, snapped to the line box, again on every render of the row and on
  every resize of it (a narrower pane rewraps). The geometry is a pure
  function (`wrapped-blame.ts`).
- Unwrapped lines are unchanged: blame follows the text in the flow, off to
  the right until scrolled.

## Consequences

- When the last visual line nearly fills the pane, the label is hidden and
  the pointer cannot reach the card on that line; the palette can.
- A web font finishing loading after placement can move the line's end
  without resizing the row; the next render or resize places it again.

## Rejected

- **Pure CSS** (block rows, inline code, blame at its static position):
  no JavaScript, but it clips at the row's edge with no ellipsis and changes
  wrapped rows' layout and hit areas.
- **The status bar**: moves blame away from the line 0139 attaches it to.
- **Truncating to any width**: a few characters (“ze…”) read as noise.
