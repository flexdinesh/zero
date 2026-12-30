# 0202: One vocabulary for agent prompts

- Status: Accepted
- Date: 2026-12-05
- Revises: [0049](0049-copyable-agent-instructions.md) (its label)
- Extends: [0120](0120-review-feedback-threads.md), [0187](0187-name-the-machine-agents-run-on.md),
  [0052](0052-welcome-tab-and-contextual-empty-state.md)

## Context

Walkthroughs and Feedback both copy text for the user to paste into an
agent, side by side in the activity bar, but said it differently. Walkthroughs
offered "Copy Agent Instructions" with the copy icon, after Refresh;
Feedback offered "Copy Prompt" with the clipboard icon, first. Their
empty views differed too: Walkthroughs led with "No walkthroughs for this
project yet." and then gave its steps out of order ("Ask an agent… Paste these
instructions into it first."); Feedback had no such line and ended on a "Copy
prompt" button that was always disabled, since a branch without threads has
no prompt. The two views also kept identical copies of the copy control and
of the message CSS.

## Decision

- **One noun: prompt.** Both views' header action is **Copy Prompt** ("Copy
  Prompt for devbox" when the project is not local, 0187); a labeled button
  reads "Copy prompt". The tooltip says what the prompt has the agent do:
  "Copy Prompt: teach your agent to publish walkthroughs", "Copy Prompt: send
  your agent to these threads". The copy announces "Prompt copied", or where
  to paste it.
- **One icon.** message-square-text, which Copy Step for Agent and Copy Thread
  for Agent already use, marks every copy meant for an agent. The plain copy
  icon stays for literal copies (paths, code, ids).
- **One place.** Copy Prompt leads each header's actions: Walkthroughs reads
  Copy Prompt, Refresh; Feedback reads Copy Prompt, More. A walkthrough's
  steps keep Back and Present first.
- **One empty-state shape.** What is empty, then the steps in the order the
  user takes them, then the action if there is one:
  - Walkthroughs: "No walkthroughs for this project yet." / "Copy the prompt
    into your agent, then ask it to explain a change or feature." / Copy prompt.
  - Feedback: "No feedback on this branch yet." ("on this detached HEAD") /
    "Select lines in a diff or file and press C to comment, then copy the
    prompt for your agent." No button: the header's Copy Prompt stays
    disabled with "Comment on code first" until a thread exists.
- **The pane agrees.** With no tab open and the Feedback view showing a
  branch without threads, the pane reads "No feedback yet", as Walkthroughs'
  reads "No walkthroughs yet".
- **One implementation.** `features/agent-prompt/` owns the control
  (`CopyPrompt.tsx`) and its words (`agent-prompt.ts`, pure); the views pass
  the prompt and its purpose. Sidebar views' messages share `.sidebar-message`.

## Consequences

- "Agent instructions" survives only as the name of the walkthrough prompt's
  content in code (`agent-instructions.ts`), not in the interface.
- Feedback offers no prompt before the first thread. A prompt that waits for
  the first comment (`zero feedback wait`, 0198) was considered and left out.
