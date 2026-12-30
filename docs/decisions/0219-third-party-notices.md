# 0219: Third-party notices in every artifact

- Status: Accepted
- Date: 2026-12-30

## Context

Zero is MIT, and links or bundles about a hundred pieces of permissively
licensed software. Their licenses ask that binary copies carry the copyright
notice and the license text. v0.2.6 did not: CLI archives held only Zero's own
license, desktop packages held none, the image held only the binary, and
minifying removes the license comments from the web app. Only px0's notice was
embedded.

A list kept by hand goes stale with every dependency update. Licenses also hide
in places a dependency list does not show: linked source files that name other
terms in a comment, npm packages that ship no license file, and code Zero or a
dependency ported.

## Decision

**One generated file, `THIRD_PARTY_NOTICES.txt`, in every artifact.** It covers
the CLI, the web app inside it, and the desktop app. The desktop package
contains the CLI, so a split would repeat most of the text.

- `tools/notices` builds it from what ships, not from lockfiles:
  - Go: `go list -deps` of `apps/zero` and `apps/desktop` for all four release
    platforms, plus the standard library. Texts come from the license and
    notice files beside linked packages, and from license comments in linked
    source files.
  - npm: a Vite plugin lists the packages in the module graph, workers, styles,
    and fonts included, with their license files.
  - Copied or adapted work: entries in `copied.go`, with texts in `texts/`.
- It fails closed: a component with no license text, a text it does not
  recognize, a license outside the allowlist, or a package whose declared
  license differs from its text stops the build. The allowlist is Apache-2.0,
  BSD-2-Clause, BSD-3-Clause, ISC, MIT, OFL-1.1, SunPro, and Unlicense.
- Upstream NOTICE files are included whole. Identical texts appear once. The
  same inputs give the same bytes.
- The output is not committed. `mise run dist`, `dist:image`, and `release`
  generate it. A plain `go build` still compiles, and its `zero licenses` says
  the notices are missing.
- `zero licenses` prints Zero's license, then the notices. The CLI embeds them
  gzip-compressed and streams them out, so a server never holds them in memory.
- `LICENSE` and the notices are in the CLI archives, beside the Linux desktop
  app, in `Zero.app/Contents/Resources` before signing, and in the image's
  `/usr/share/doc/zero/`, which is labeled MIT. `release:verify` requires them.
- The validation image embeds the CLI's and web app's notices. The desktop
  group checks the desktop app's modules, so desktop changes do not rerun the
  browser group.

Findings recorded as data:

- `filepath-securejoin` is BSD-3-Clause here. Its MPL-2.0 part, `pathrs-lite`,
  is not linked; a linked file marked MPL-2.0 fails the build.
- The MCP SDK's CC-BY-4.0 covers its documentation, which does not ship.
- `ondine` 0.0.3 omits the notice of Pele, whose code it ports, and `lru_map`
  ships no license file. Their texts are added by hand.
- The Omarchy, Dracula, and Solarized palettes are credited.

The Stageshow kit under `apps/site` only renders documentation media, so it is
not listed.

## Consequences

- A dependency with a new license stops the release until someone reads it.
- `mise run dist` on one machine also lists the other platforms' modules, so a
  first build downloads a few more.
- Each CLI binary grows by about 50 KB, and each package by the compressed
  text.
- Code copied by a dependency without a full license comment is not detected.
  Known cases are listed in `copied.go`.
