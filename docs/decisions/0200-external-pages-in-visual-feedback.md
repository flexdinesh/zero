# 0200: External pages in visual feedback

- Status: Accepted
- Date: 2026-12-04
- Extends: [0178](0178-agent-facing-visual-thread-output.md),
  [0176](0176-visual-feedback-targets.md), [0184](0184-browser-view-and-in-page-comments.md),
  [0187](0187-name-the-machine-agents-run-on.md)

## Context

A visual thread is stored in the open project's branch feedback whatever
page it was taken on. The Browser tab opens any site, so a reviewer can
comment on a live site that has nothing to do with the project: a reference
design, a competitor's page, production. The agent then read that URL under
the project's repository and branch, with `Code at: <HEAD>`, and nothing
said the page was not the project's. Separately, a single thread's Copy
Thread for Agent named the project and feedback ID but not the branch, which
Copy Prompt names.

## Decision

- **The rule.** A visual thread's page is the project's when its host is
  loopback (`page.localhost` is `project` or `viewer`); any other host is
  an **external page**. A pasted image (no `page`) is unchanged. The rule is
  derived from stored data: the server leaves `Localhost` absent exactly
  for a host that is not loopback (0176), so it applies to existing threads
  too. No setting, field, or composer control is added.
- **No commit.** New threads on an external page record no `head`. Output
  never prints `Code at` for an external page, even one stored before this
  decision.
- **One line for agents.** `zero feedback show`, MCP `feedback_show`, and
  the web app's Copy as Markdown and Copy Thread print, after `Page:` where
  the `Localhost:` line goes, `External page: a site not served from this
  project; the repository, branch, and commit may not apply`.
  `testdata/feedback/visual/show.md` pins it with thread 9, which carries a
  `head` stored before this decision to pin that it is not printed.
- **JSON unchanged.** `--json` agents tell an external page by `visual.page`
  present without `localhost`; the contract comments say so. A derived
  `external` field would repeat what `localhost` already encodes.
- **A quiet marker.** The Feedback view's row, the screen tab's Page fact,
  and the Browser view's "On this page" rows show a globe icon and
  "External page" in muted text (the screen tab: "External page: not served
  from this project"), with the same explanation as a tooltip and in each
  row's accessible name. The screen tab drops "code at" for external pages.
- **Copy Thread names the branch.** It reads `Feedback <id> thread <n> on
  branch <branch> in <project>`, or `on a detached HEAD`, as Copy Prompt
  does.

## Consequences

- An agent reading an external page's thread knows the repository, branch,
  and commit around it may not apply, and has no commit to chase.
- A project served on a non-loopback dev host (a LAN IP, a custom hostname)
  reads as external. Mapping origins to projects is out of scope; the line
  says "may not apply", not "does not".
- A project-less feedback bucket for external pages is out of scope; those
  threads still live in the open project's branch feedback.
