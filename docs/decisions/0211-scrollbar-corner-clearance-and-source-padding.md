# 0211: Scrollbar corner clearance, Source padding, and level cards

- Status: Accepted
- Date: 2026-12-21
- Amends: [0140](0140-overlay-scrollbars.md) (a lane runs its area's whole
  edge), [0210](0210-floating-page-and-cards.md) (the floating page and
  Source Control's cards)

## Context

0210 rounded the page and the cards to 10px. Three things did not follow:

- An overlay scrollbar's lane still ran its area's whole edge, so at the top
  and bottom its thumb sat inside the corner's curve.
- Source drew its first line flush under the page's top edge. Preview already
  had the page's 32px padding.
- Source Control's first card sat 3px above the page: the sidebar's 32px
  header was followed by the 2px progress sweep (net 1px) and no gap, while
  the page sat below a 32px toolbar and a 4px gap.

## Decision

- **A lane's ends keep clear of rounded corners at them.** A vertical lane
  meets top-right and bottom-right corners, a horizontal lane bottom-left and
  bottom-right. Where a corner of the scroll area or of a box that clips it
  sits at the lane's end (within 1px), the end moves in by that corner's
  curve inside its border (9px for the page's 10px corner and 1px edge); the
  largest wins. Both bars on one area still leave each other the corner,
  whichever is larger. This holds for every rounded area: the page, the Files
  rail, Source Control's cards, menus, and dialogs. Square areas, phones'
  page included, keep the whole edge. The thumb itself is unchanged.
- Corner radii are read from computed style when a bar takes a new area, when
  the window resizes, and when its area resizes (crossing the phone
  breakpoint squares the page), never per frame (0140). The pure rule is
  `cornerClearance` in `lib/scrollbar-geometry.ts`; `lib/rounded-box.ts` reads
  the DOM.
- Find's match ruler shares the thumb's track: inside the page's border and
  clear of its corners.
- **Source pads its lines** by `--source-padding-block` (`--space-3`, 12px)
  at the top and bottom. Edit mode pads its content the same, so switching
  between them does not move the text. Preview is unchanged.
- **Source Control's cards start level with the page**: the card list takes
  the page's 4px gap (`--space-1`) below the band, and the progress sweep
  shows in that gap without taking room.

## Consequences

- A lane on the page is 18px shorter; a short page's thumb is slightly
  shorter too.
- Source shows 24px less code per screen.
- The browser suite checks the page's lane clearance, the square phone page,
  and the cards' top line.

## Rejected

- Clipping a full-height lane to the corner's curve: the thumb's end bends
  with the border and reads as a bulge.
- A floating pill thumb, further from the edge: a visual change beyond the
  problem.
