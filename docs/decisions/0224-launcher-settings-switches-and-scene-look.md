# 0224: A project launcher, settings rows with switches, and scenes in the app's look

- Status: Accepted
- Date: 2026-12-31
- Revises: [0153](0153-links-name-their-project.md) (the Choose a project page),
  [0165](0165-tab-code-size.md) and
  [0204](0204-reading-sizes-and-borderless-edge-to-edge-rows.md) (code size)
- Extends: [0210](0210-floating-page-and-cards.md) to Choose a project,
  Settings, and the faux app scenes; [0033](0033-design-tokens-and-ui-primitives.md)
  with `Switch`; [0164](0164-readme-cover-recorded-from-a-scene.md),
  [0208](0208-guide-demos.md)

## Context

Three surfaces had not followed the floating page. Choose a project was a
document-colored page with one flat list: a served folder looked like one of
its own projects, the last opened project was a mark somewhere in the list,
and the arrow keys did nothing. Settings filled a whole item on hover although
only its control answered the pointer, put a two-value select on every on/off
setting, marked changed values with an accent side bar, and sat on the raised
color of small popovers. The README cover and guide demos still drew the old
chrome. Code at 14.5px also read larger than the 14px names, tabs, and prose
around it, since JetBrains Mono has a taller x-height than Inter.

## Decision

- Code in tabs is 14px (`--code-content-scale: 28/26`) on the same 24px rows.
- Choose a project is a launcher: one card on the ground, holding a search
  field that keeps the focus, the rows, and a footer with the keys and, where
  the server manages roots, Open folder….
  - The last opened project comes first, in its own group, already active.
  - Each served folder's projects list under the folder's name, the folder
    itself last as "Everything in <name>". Folders that hold nothing else
    share a "Folders" group.
  - Up and Down move, Enter opens, Right and Left show and hide a repository's
    worktrees, Escape clears the search. The page is a combobox over a
    listbox, as the project picker is.
  - "Serving N folders." goes: the groups say it. Row identities leave out
    `github.com/`; the title keeps the whole identity.
  - Welcome keeps `ProjectList`.
- A settings row names the setting on the left and holds its control on the
  right, with a line between rows. Rows paint no hover or focus fill.
  - On/off settings use `Switch`, a few choices a `SegmentedControl` at field
    height, and long lists a `Select`.
  - A changed value says "Modified" in accent beside its name, with its reset
    before the control. No side bar.
  - Search, the categories, and the Modified filter share the left rail.
  - The dialog follows the window: rail and bands on the ground, settings on
    the document surface.
  - Descriptions are one or two short sentences; how language servers run is
    in the docs.
- No side stripe marks state or decorates a box in the app, as on the site. Git
  change marks in the gutter, Markdown quotes, and the docs outline's track
  stay: there the line is the content.
- The faux app in `apps/site/src/landing/scenes/` draws the floating page in
  the app's own colors, for the cover and every guide demo.

## Consequences

- Settings' on/off controls have the `switch` role; Language Servers is a
  group of pressed buttons. Accessible names stay "Category: Title".
- The launcher shows the logo. It is the one page with no workspace, so the
  rule against a logo above the workspace still holds.
- When the app's chrome changes, the scenes' shared CSS changes once and the
  cover and demos are recorded again.
- The cover encodes at quality 95, not 82, and grows from about 2 MB to 3 MB: at
  82 the soft panels kept a residue of their fades.

## Rejected

- One flat page with a "Continue" card: it repeats the first row in another
  shape and pushes the list down.
- Settings without a rail, in cards: fewer clicks today, but Notifications and
  Experimental already make the desktop app's list long.
- A tint on the changed row: it brings back the fill this removes.
