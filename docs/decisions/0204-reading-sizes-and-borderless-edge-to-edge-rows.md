# 0204: Reading sizes and borderless edge-to-edge rows

- Status: Accepted; code size revised by [0224](0224-launcher-settings-switches-and-scene-look.md)
- Date: 2026-12-06
- Revises: [0122](0122-type-roles-and-list-size.md) (list row height),
  [0165](0165-tab-code-size.md) (source size and rows),
  [0167](0167-sans-file-names-and-chrome.md) (file name and tab size)
- Supersedes: [0222](0222-row-state-paint-clears-scrollbar-lane.md)'s trailing
  paint inset and commit range outline; the selection mark on rows from
  [0109](0109-neutral-selection-fill.md) and 0222
- Extends: [0140](0140-overlay-scrollbars.md), [0149](0149-row-insets-and-scrollbar-clearance.md)

## Context

Next to Zed, Zero read small and tight: 13px file names and tabs, 13.5px
source on 22px lines, 24px tree rows. Explorer names were also a step under
every other sidebar list (14px, 0122). Row hover and selection stopped short
of the sidebar's edges: the tree's host and list were inset on both sides,
and shared rows ended their paint 10px before the scrollbar lane (0222).
Selected rows drew a 1px accent ring, and translucent scrollbar thumbs let
row fills and that ring show through, so rows read as painted over the
scrollbar.

Rendered and compared: today's sizes; the Font Size default raised from 13 to
14px, which scales chrome, icons, and spacing too; and a retune of the text
read in place, with chrome unchanged.

## Decision

- **Reading sizes, chrome unchanged.** File names (`--text-file`) and tabs
  (`--text-tab`) take the list size, 14px. Code in tabs is 14.5px
  (`--code-content-scale` 29/26) on 24px rows (`--source-line-height`),
  about 1.66. List rows (`--row-list`) and Pierre tree rows are 26px; narrow
  screens keep 32px. Headers, the status bar, icons, controls, and spacing
  keep their sizes. Every size stays in rem and scales with Font Size.
- **Rows run edge to edge.** Pierre trees drop their host and list insets;
  their item padding keeps names where the insets put them. `ListRow` and
  `ListButton` paint states across the whole row. 0149's content insets
  stay: trailing content ends 4px clear of the lane.
- **Selected rows are a fill alone.** `--color-row-selected`, 16% ink, twice
  the hover layer, with no ring: lists, trees, and a commit range's whole run.
  Trees draw their focus outline only for keyboard focus, so a click shows the
  fill alone; `ListRow` keyboard focus keeps its outline. Menus, pressed
  IconButtons, and ToggleButtons keep the accent ring.
- **Scrollbars stay over rows.** Overlay thumbs mix the scrollbar ink
  (`--scrollbar-thumb-ink`, more hovered and dragged) over the first opaque
  background behind their scroll area, read when a bar shows or changes area.
  Thumbs are opaque, so row fills sit behind them. Native thumbs, for touch
  and Pierre's wide diff code, stay translucent.

## Consequences

- About 8% fewer source lines and sidebar rows per screen.
- Selection relies on a fill under 3:1 against its surface (WCAG 1.4.11);
  keyboard focus still draws a 3:1 outline. DESIGN.md's rule against color
  alone now excepts selected rows.
- A theme change reaches a thumb already shown on its next show. An area with
  no opaque background behind it keeps a translucent thumb.
- Browser tests assert the new sizes and borderless, full-width row paint.
