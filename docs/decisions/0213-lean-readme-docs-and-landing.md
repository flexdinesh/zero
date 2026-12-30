# 0213: Lean README, docs, and landing

- Status: Accepted; the speed section and its figures superseded by
  [0214](0214-zero-bench-and-the-speed-section.md); the install
  script redirect superseded by [0215](0215-install-from-the-repository.md); the
  screenshot's edge amended by [0216](0216-lift-the-app-screenshot.md)
- Date: 2026-12-27
- Supersedes: [0106](0106-feature-rows-landing.md) and
  [0141](0141-landing-scenes-and-feedback-row.md)'s landing;
  [0144](0144-docs-home-feature-index.md); [0142](0142-sidebar-led-docs.md)'s
  docs home cards; [0102](0102-sharp-slate-panes.md) and
  [0105](0105-walkthrough-landing.md)'s square corners and "facts, not
  benchmarks" on the site
- Keeps: 0142's layout, [0164](0164-readme-cover-recorded-from-a-scene.md)'s
  README cover, [0208](0208-guide-demos.md)'s guide demos

## Context

The README had grown to 1,500 words and the docs to 7,700, and both listed
every feature at the same weight. The landing gave each of seven features its
own animated or drawn scene, in the square look the app left in 0210. Nothing
said why to choose Zero: it is fast and small, agents write while people
review, worktrees sit side by side, comments go to the agent from code or a
page, and the code can be remote.

## Decision

**The README sells, the docs explain.** The README keeps its intro and cover,
then Quick start, one bullet per guide, and License. `docs/cli.md` is gone:
`/docs/cli` is the one command reference.

**The docs are Start, Guides, and Reference.** Start is the introduction and
the quick start, which owns install, update, and uninstall. Each guide is one
task: explore, review, comment on code, comment on a web page, walkthroughs,
agents, remote. It opens with its demo and three or four steps. Reference holds
commands, the desktop app, security, and limits. A fact lives on one page. The
quick start stays at `getting-started`, because released binaries link to that
file on GitHub. Other old paths redirect.

**The landing is one screenshot and short text.** A headline, the install
command, the app, then speed and six blocks that each link to a guide. The
screenshot is the real app on a sample repository, in light and dark, with a
phone capture for narrow screens. Browser feedback is marked Experimental here
and in its guide, because it needs a setting.

**Speed is a published number, with its method.** The landing names the version
and machine, and `/docs/limits#speed` says what was timed. The figures are the
server's: 8 ms is launch to first response, not to a window, and 28 MB is the
server process, not the web view.

**`zero.hoplabs.dev/install.sh` redirects to the script on `main`** (302, in
`apps/site/public/_redirects`), so the command fits on one line. The app, the
CLI, and `zero update` keep the GitHub address and do not depend on the site.

**The site takes the app's radii** (0210): 6px controls and 10px panes. The
scenes behind the cover and the demos keep their own colors in
`landing/scenes/tokens.css`, which only their recorders load.

## Consequences

- The screenshots in `apps/site/public/app/` go stale when the app's look
  changes. To retake them, run `zero browser` on a sample branch with one
  answered thread, open `/view?review=branch`, and capture 1240 × 760 at 2x and
  390 × 620 at 3x in both themes, as WebP.
- The speed figures describe 0.2.6. Measure again before changing them.
