# 0203: Teach agent prompts to new users

- Status: Accepted
- Date: 2026-12-06
- Supersedes: [0202](0202-one-vocabulary-for-agent-prompts.md)'s empty-state
  shape and the pane's "No … yet" headings
- Extends: [0052](0052-welcome-tab-and-contextual-empty-state.md),
  [0184](0184-browser-view-and-in-page-comments.md),
  [0187](0187-name-the-machine-agents-run-on.md)

## Context

The empty Walkthroughs view read "No walkthroughs for this project yet. Copy
the prompt into your agent on controlbox, then ask it to explain a change or
feature." with a "Copy prompt for controlbox" button. It works for people who
know Zero. A new user is not told what a walkthrough is, reads "controlbox"
as a feature rather than the machine their agent must run on, and is not told
that Copy puts text on the clipboard for another app. After the copy, the
button said "Copied" for 1.6 seconds and nothing said what came next. Feedback
and the Browser had the same gap.

## Decision

- **Define, then steps.** An empty Walkthroughs, Feedback, or Browser view
  leads with one sentence saying what the feature is, then numbered steps in
  the order the user takes them (`components/ui/steps.tsx`: todo, now, done).
  - Walkthroughs: Copy the setup prompt (the button), Paste it into your
    agent, Ask what to explain.
  - Feedback: Comment on code, Copy the prompt (the header's, which waits for
    a first thread), Paste it into your agent.
  - Browser: Open a page of your app (**Enter an address** focuses the
    Browser tab's address field), Comment on what you see, Send it to your
    agent. The last two show only where the Browser takes comments.
- **Name the agents.** Steps name "Claude Code, Codex, or any coding agent".
- **Explain the machine.** When the project is not local, the paste step names
  the machine and says why: "controlbox is the machine serving this project.
  The code is there, so your agent runs there too." The header Copy Prompt
  tooltip adds the first sentence. A local project names no machine.
- **Copy reports in place and waits.** The labeled button reads **Copied to
  clipboard** in success ink; the first step checks, the second becomes
  current, and a line says the view waits for the agent. The wait lasts until
  a walkthrough arrives or the view is left or reloaded (in memory only). The
  header icon keeps its brief check.
- **Feedback says where to paste.** Copy Prompt in the Feedback header opens a
  success notice bar under the header: "Prompt copied to clipboard. Paste it
  into your agent on controlbox. Its replies show in each thread." The agent's
  next message anywhere in that feedback (`repliedSince`), switching feedback,
  or Dismiss ends it.
- **The pane teaches.** With no tab open, an empty Walkthroughs or Feedback
  view's pane shows a heading, a paragraph, an illustrative example of the
  result (hidden from assistive tech), and the three steps
  (`features/agent-prompt/AgentTeaching.tsx`). The Browser view always opens a
  Browser tab, so the Browser teaches in that tab's empty stage, before its
  first page, where it takes comments. The steps stack in a narrow pane.

## Consequences

- `features/agent-prompt/agent-prompt.ts` owns the onboarding words
  (`agentExamples`, `machineNote`, `machineExplanation`, `pasteStep`,
  `teachingFlow`), pure and tested.
- `Notice` gains a `success` tone; outline buttons show a copy's status.
- The example content is static illustration, so it cannot drift from data
  but must be kept plausible by hand.
