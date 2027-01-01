# 0207: Zero Dev icon is amber with a DEV band

- Status: Superseded by [0225](0225-one-icon-set-and-lime-zero-dev.md)
- Date: 2026-12-12
- Supersedes: [0199](0199-zero-dev-and-release-installation.md)'s launcher
  icon ("Cobalt tile with a white Z")

## Context

Zero Dev's cobalt tile with a white Z told it apart from stable Zero only by
color. Beside other blue icons in a Dock or launcher it did not say "dev".

## Decision

**Zero Dev's icon is an amber tile with a graphite Z and a graphite DEV
band.** The Z keeps stable Zero's size and position. A full-width band covers
the bottom 20% of the tile and may overlap the Z. It reads DEV in amber.

| Part | Color |
| --- | --- |
| Tile | `#ffc233` |
| Z and rails | `#2b2d33` (stable Zero's tile graphite) |
| Band | `#2b2d33` |
| DEV | `#ffc233` |

DEV is drawn as paths in the mark's language (square cuts, chamfers), never
set in a font, so every renderer draws the same letters.

Zero Dev has its own masters: `docs/brand/tile-dev.svg` (Linux PNG) and
`docs/brand/tile-macos-dev.svg` (macOS squircle). `docs/brand/icns.mjs` takes
the master to render; `dev-icon.css` is removed, since a stylesheet can
recolor but not add the band.

## Consequences

- At 16 and 32 px the band still shows as a dark strip under the Z.
- On Linux the band meets the Z's bottom bar; on macOS the Z is smaller on its
  tile and the band stays below it.
- Brand changes to the mark must also update the two dev masters.
