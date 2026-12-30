# 0217: The install command stays on one line

- Status: Accepted
- Date: 2026-12-30
- Amends: [0213](0213-lean-readme-docs-and-landing.md)'s install field, and
  [0215](0215-install-from-the-repository.md)'s wrapping on narrow screens

## Context

The repository URL (0215) made the command 86 characters. Below 61rem it
wrapped to three lines and split words: `ins/tall.sh` on a tablet, `zer/o` on a
phone, where it was also centered over a full-width Copy and the field was
about 140px tall. A refused copy told touch screens to press Cmd/Ctrl+C.

Of ten developer tools' sites viewed on a phone, six showed a command on the
first screen, each with a copy icon beside it. Four kept it on one line, cut
off where it was too long; two wrapped it. A command on the site's own domain
would not fit a phone either, so 0215 stands.

## Decision

**The landing's install command never wraps.** Where it doesn't fit, up to
61rem, it scrolls sideways under a fade at its right edge.

- Up to 37.5rem, Copy is a 44px icon that becomes a check once copied. Its name
  stays Copy for screen readers. Wider, it keeps its words.
- Copy is 44px tall for a coarse pointer at every width.
- A refused copy selects the command and says "Hold text to copy" to a coarse
  pointer, "Press Cmd/Ctrl+C" otherwise.
- The command takes keyboard focus, so the arrow keys can scroll it.

Wrapping at slashes, a link to the script, and a Share button on phones were
considered and not chosen. Docs code blocks do not change.

## Consequences

- The field is 58px tall on phones, so more of the screenshot shows.
- On a phone the repository's name is out of view until the command is
  scrolled.
- Changing the command's length moves the width it fits at: update the 61rem
  query in `landing.css`.
