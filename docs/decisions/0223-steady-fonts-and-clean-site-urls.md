# 0223: Steady fonts and clean URLs on the site

- Status: Accepted
- Date: 2026-12-30
- Amends: [0103](0103-site-on-workers-static-assets.md)'s Wrangler config, and
  [0142](0142-sidebar-led-docs.md)'s docs type

## Context

The site's text moved while its fonts loaded. Nothing set cache rules, so the
browser asked for every font again on each page load. The docs also used Vocs'
own Geist, though `DESIGN.md` names Inter. `/docs/x` redirected to `/docs/x/`
while every link used the short form, and there was no canonical URL or sitemap.

## Decision

- **Fonts never swap under text on screen.** `src/fonts.css` declares Inter and
  JetBrains Mono with `font-display: optional` and a local fallback at the same
  size; `_slots.tsx` preloads both. A font that arrives late waits for the next
  page load. The docs use Inter, as the landing does.
- **Files with a content hash in their name are cached for a year**
  (`public/_headers`). `/assets/md/*` keeps its names, so it is not.
- **Page URLs have no trailing slash** (`html_handling` in `wrangler.jsonc`).
- `baseUrl` gives canonical URLs and a sitemap. `head.base` is off, or Vocs'
  `<base>` would load every asset from the live site, also in previews.
- `/docs/x.md` serves a page's Markdown to agents (`public/_redirects`).
- `scripts/check-output.mjs` checks all of this on the built files, in
  `pnpm build:site`.
- Vocs is 2.14.1, with the same patch. Waku stays at 1.0.0-rc.5: Vocs 2.14.1
  does not build with rc.6 to rc.8.

## Consequences

- A first visit on a slow connection can show Arial at Inter's size until the
  next page load.
- Recordings and screenshots keep their names, so a redone one can be a day old.
