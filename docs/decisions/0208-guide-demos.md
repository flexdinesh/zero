# 0208: Task demos and consolidated guides

- Status: Accepted; guide list superseded by [0213](0213-lean-readme-docs-and-landing.md)
- Date: 2026-12-13
- Extends: 0141, 0142, 0144 and 0164

## Context

Readers need to see a complete task before following the steps. The landing
scenes already illustrate Zero with synthetic projects. The README's animated
WebP loops continuously and offers no playback controls.

## Decision

Getting started covers desktop installation. Explorer covers file editing
and code navigation. Old guide paths redirect to their new homes. Review
feedback separates code and UI comments, each with a demo and steps.

Each task uses the landing's Stageshow kit. Record a silent 60 fps MP4 and
a WebP of its last frame at twice the design resolution for each layout
and theme. A native video plays once in view, pauses offscreen and holds
the result. Readers can pause or replay. Reduced motion starts on the still.
The text describes the whole task independently of the animation.

## Consequences

The exports add files to Git, but only the matching variant loads. The docs
ship a small player. The scenes, capture clock and encoder stay out of the
docs runtime. Regenerate after changing a scene or shared styles. From the
repository root with Playwright Chromium and ffmpeg installed, run

```sh
node apps/site/src/docs/demos/record.ts
```

Pass scene names such as `explorer` or `code-feedback ui-feedback` to
refresh just those assets. Inspect both sizes in light and dark before
committing the files under `apps/site/public/demos`.
