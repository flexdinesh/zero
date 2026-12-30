# 0210: Floating page and cards

- Status: Accepted; its scenes consequence superseded by [0224](0224-launcher-settings-switches-and-scene-look.md)
- Date: 2026-12-20
- Supersedes: [0102](0102-sharp-slate-panes.md)'s square corners, hairline
  panes, active tab and activity row; [0056](0056-borderless-editor-tabs.md)'s
  tabs that join the document; [0133](0133-sidebar-field-edges.md)'s sidebar
  field edge; [0044](0044-srcz-light-state-contrast.md)'s chrome hover
- Amends: [0045](0045-selection-marks-and-field-edges.md) (field edges),
  [0119](0119-desktop-title-band-on-macos.md) and
  [0185](0185-title-band-in-every-desktop-window.md) (title band hairline),
  [0172](0172-find-in-file.md) and
  [0135](0135-walkthrough-narration-panel-and-one-way-review-scroll.md) (their
  bands are cards), [0209](0209-stage-and-commit.md) (the composer's edge)

## Context

0102 drew every pane square, flush, and divided by hairlines. With Source
Control's three panes, their filter and composer, the tab strip, the toolbar,
and the status bar, a window held a dozen full-width lines of equal weight, and
nothing said which region was the document. The layout, text sizes, and theme
colors were right and stay.

## Decision

**One ground.** The activity rail, sidebar, tab strip, status bar, and macOS
title band paint nothing: they sit on `--color-workspace-chrome`, the window's
background. Dark themes use their `canvas`. Light named themes use
`surface-secondary`, since muted and status text falls under 4.5:1 on six of
their canvases; Zero Light's canvas passes and is used. `theme-color`, and with
it the desktop window's background, follows the ground.

**The document floats on it.** `main` is a card on `surface`, with a faint edge
(`--color-line`, 70% of `border`) and a 10px corner, `--pane-gap` (6px) from the
sidebar, the window, and a review's Files rail, which is a card of its own. The
gaps are the resize handles. The find bar and the walkthrough narration are
cards between the toolbar and the page.

**Source Control's sections are cards.** Uncommitted, Commits, and Branches keep
their order, sashes, and weights; a closed one is a slim bar that keeps its
summary. The commit composer is one filled box, so focus rings the whole box.
Uncommitted's default weight rises from 0.35 to 0.45, since it also holds the
composer. Saved weights are unchanged.

**The open tab is a pill.** The open tab, the active view, and the pressed
toolbar mode share one fill, `--color-active`, inset from their band. No
dividers, strip line, or accent edge.

**Corners have five steps**, named for what they round: `--radius-mark` 4px
(checkboxes, chips, 20px controls), `--radius-control` 6px, `--radius-card` 8px
(menus, the find bar), `--radius-pane` 10px, `--radius-overlay` 12px (dialogs
and popovers). stylelint allows only these, `0`, and `inherit`. Lists, trees,
diffs, tables, and code stay square and run to their card's edges. The drawer
stays square; the sheet rounds its top.

**Fields are fills.** A field is the hover layer with no edge; focus and invalid
keep their border and ring. Placeholder and trailing text take
`--color-field-ink` (60% of the way to `text-primary`), which holds 4.5:1 on the
fill in every theme. Checkboxes keep a 3:1 edge.

**Phones stay edge to edge.** Under 48rem the page has no gap or corner, only
its top and bottom lines. Controls, overlays, and the cards in the Source
Control drawer are the same.

## Consequences

- A resting field's boundary is under 3:1 (WCAG 1.4.11), which 0045 held. Its
  icon, placeholder, and text identify it, and `prefers-contrast: more` restores
  the 3:1 edge. Forced colors draw the transparent border.
- The open tab, active view, and pressed mode are marked by a fill and darker
  ink alone, as rows have been since 0204. `aria-pressed` and `aria-selected`
  still say it.
- `--color-chrome-hover` is gone; the ground takes `--color-hover`.
- A Browser tab's page has square lower corners, because the desktop app paints
  the guest page there as a rectangle.
- The site keeps 0102's square world, and its faux app scenes the old chrome.

## Rejected

- Cards for every region, sidebar included: too many boxes around a file tree.
- Commits in the right pane: it would share the Files rail's place and leave
  the review whenever the tab changes.
