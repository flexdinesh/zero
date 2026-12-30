import { agentWhere, machineLabel, type AgentPlace } from "../../lib/agent-place.ts"
import type { CopyStatus } from "../../lib/clipboard.ts"

// One vocabulary for the views' prompts an agent is given (decision 0202):
// every view says Copy Prompt, its tooltip says what the prompt has the
// agent do, and a project that is not local names the machine the agent
// runs on (decision 0187). Pure; CopyPrompt.tsx only renders it.

// Purpose completes "Copy Prompt: …" for a view, given where the agent runs
// ("on devbox", "in the sandbox", or "" for a local server).
export type PromptPurpose = (where: string) => string

// promptActionLabel names the header icon: "Copy Prompt for devbox".
export function promptActionLabel(place: AgentPlace): string {
  const machine = machineLabel(place)
  return machine ? `Copy Prompt for ${machine}` : "Copy Prompt"
}

// promptButtonText is the labeled button's text, which reports the copy.
export function promptButtonText(place: AgentPlace, status: CopyStatus): string {
  if (status === "copied") return "Copied to clipboard"
  if (status === "failed") return "Copy failed"
  const machine = machineLabel(place)
  return machine ? `Copy prompt for ${machine}` : "Copy prompt"
}

// promptCopied is the copy's announcement, and a remote copy's tooltip.
export function promptCopied(place: AgentPlace): string {
  const where = agentWhere(place)
  return where ? `Copied: paste into your agent ${where}` : "Prompt copied: paste into your coding agent"
}

// promptActionTitle is the header icon's tooltip.
export function promptActionTitle(place: AgentPlace, status: CopyStatus, purpose: PromptPurpose): string {
  if (status === "failed") return "Copy failed"
  const where = agentWhere(place)
  if (status === "copied" && where) return promptCopied(place)
  const note = machineNote(place)
  return `Copy Prompt: ${purpose(where)}${note ? `. ${note}` : ""}`
}

// promptButtonTitle is the labeled button's tooltip: why it is disabled, or
// where to paste once copied for an agent elsewhere.
export function promptButtonTitle(place: AgentPlace, status: CopyStatus, disabledReason?: string): string | undefined {
  if (disabledReason) return disabledReason
  return status === "copied" && agentWhere(place) ? promptCopied(place) : undefined
}

// Onboarding words (decision 0203): what a new user is told about the
// agent and the machine it runs on, in the empty views and the panes.

// agentExamples names agents a new user already knows.
export const agentExamples = "Claude Code, Codex, or any coding agent"

// machineNote says what the named machine is; "" for a local server.
export function machineNote(place: AgentPlace): string {
  if (place.place === "local") return ""
  if (place.place === "sandbox") return place.host ? `The sandbox ${place.host} serves this project.` : "A sandbox serves this project."
  return place.host ? `${place.host} is the machine serving this project.` : "A remote machine serves this project."
}

// machineExplanation adds why the agent runs there; "" for a local server.
export function machineExplanation(place: AgentPlace): string {
  const note = machineNote(place)
  return note ? `${note} The code is there, so your agent runs there too.` : ""
}

// Teaching names the features whose empty panes teach their flow.
export type Teaching = "walkthroughs" | "feedback" | "browser"

export interface FlowStep {
  title: string
  detail: string
}

// teachingFlow is a feature's three steps, short enough for the pane.
export function teachingFlow(kind: Teaching, place: AgentPlace): readonly FlowStep[] {
  const where = agentWhere(place)
  const paste = { title: where ? `Paste it ${where}` : "Paste it into your agent", detail: `${agentExamples}.` }
  switch (kind) {
    case "walkthroughs":
      return [
        { title: "Copy the prompt", detail: "From the Walkthroughs view." },
        paste,
        { title: "Ask", detail: "“Walk me through…” It shows up in the list." },
      ]
    case "feedback":
      return [
        { title: "Comment", detail: "Select lines in a diff or file, press C." },
        { title: "Copy the prompt", detail: "From the Feedback header." },
        { ...paste, detail: "Your agent replies in each thread and fixes the code." },
      ]
    case "browser":
      return [
        { title: "Open a page", detail: "Your dev server’s address." },
        { title: "Comment", detail: "Click the part of the page you mean." },
        { title: "Send it", detail: `Copy the Feedback prompt into your agent${where ? ` ${where}` : ""}.` },
      ]
  }
}

// pasteStep is the step that pastes a copied prompt: where, and with what.
export function pasteStep(place: AgentPlace): { title: string; detail: string } {
  const where = agentWhere(place)
  return {
    title: where ? `Paste it into your agent ${where}` : "Paste it into your coding agent",
    detail: [`${agentExamples}.`, machineExplanation(place)].filter(Boolean).join(" "),
  }
}
