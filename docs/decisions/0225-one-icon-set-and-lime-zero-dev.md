# 0225: One icon set for every platform, and a lime Zero Dev

- Status: Accepted
- Date: 2027-01-02
- Supersedes: [0207](0207-zero-dev-amber-icon.md) (amber Zero Dev icon)
- Revises: [0104](0104-source-zero-logo.md)'s inline favicon and
  [0108](0108-wider-mark-and-macos-squircle-icon.md)'s square Linux tile and
  hand-made rasters

## Context

The macOS icon followed the platform; the rest did not. Zero Dev had its own
launcher icon, but in a browser it had stable's favicon and title. The web app
had no icon for a phone's home screen or for clients that ask for
`/favicon.ico`. The site's home screen icon had a white frame. Linux showed a
hard square with a larger Z, from one 1024px file in the 512px folder. At 16px
the DEV band was an unreadable strip, and Chrome Canary is gold as well.

## Decision

**Zero Dev is lime** (`#c5ec3d`), with a graphite Z, darker lime rails
(`#5f7d00`), and a graphite DEV band. One logo recolored per channel is what
Chrome and VS Code do. Lime is far from stable's graphite and coral in hue and
in lightness, so it does not rest on hue alone. Coral read as an error.

**One tile.** macOS and Linux share the rounded tile: an 824 body in a 1024
canvas, about GNOME's proportion too. At 32px and under the band is left out
and the Z grows.

| Place | Files |
| --- | --- |
| macOS | `icon.icns`, the small art at 16 and 32pt |
| Linux | 16, 24, 32, 48, 64, 128, 256, and 512px in the icon theme |
| Browser tab | `favicon.svg`, and `favicon.ico` (16, 32, 48) |
| iOS, iPadOS | `apple-touch-icon.png`, 180px, edge to edge |
| Android, Chrome | `manifest.webmanifest`: 192, 512, and a 512 maskable |

Stable's `favicon.svg` is the bare Z, which is larger at 16px and follows light
and dark. An `.ico` cannot, so it has the tile. Zero Dev always has its tile,
which also replaces the mark in the status bar, Welcome, and Choose a project,
and its page titles say Zero Dev. There is no Windows app; a browser there uses
the `.ico` and the manifest.

**A home screen icon opens a browser tab** (`"display": "browser"`) on the page
it was made from. Full screen has no Back on an iPhone, and would make desktop
Chrome offer to install a second Zero.

**The server picks the set.** `/assets/icons/<identity>/` holds each one, the shell is
stamped with its own, and `/favicon.ico` answers clients that read no HTML. The
policy adds `manifest-src 'self'`. Icons stay behind a remote's token. Pages
Vite serves use Zero Dev's icons, as source builds.

**One script draws everything.** `mise run icons` runs `scripts/icons.ts`, which
holds the mark, the tile, and a palette per channel, and renders with resvg.
`tests/icons.test.ts` fails when a committed file differs.

**Each Linux size has its own row in the ownership record**, `icon-<size>`, so
updates and uninstall treat it as any other owned file.

## Consequences

- Fewer masters to keep alike, and one more build-time dependency
  (`@resvg/resvg-js`).
- An older CLI reads the new record as not owned by the script, and prints
  instructions instead of updating itself. Installing replaces that CLI first.
- The `.icns` has no 1x entries at 16 and 32pt: with them macOS 27 put the
  small icon on a grey plate. A display that is not Retina shows the large art
  scaled down there, band included. Everything else was checked on macOS 27 and
  has no plate.
- macOS dark, clear, and tinted icons need an Icon Composer file compiled with
  Xcode. macOS derives them from the `.icns` until then.
