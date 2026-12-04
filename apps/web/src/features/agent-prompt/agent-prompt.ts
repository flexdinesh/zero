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
  if (status === "copied") return "Copied"
  if (status === "failed") return "Copy failed"
  const machine = machineLabel(place)
  return machine ? `Copy prompt for ${machine}` : "Copy prompt"
}

// promptCopied is the copy's announcement, and a remote copy's tooltip.
export function promptCopied(place: AgentPlace): string {
  const where = agentWhere(place)
  return where ? `Copied: paste into your agent ${where}` : "Prompt copied"
}

// promptActionTitle is the header icon's tooltip.
export function promptActionTitle(place: AgentPlace, status: CopyStatus, purpose: PromptPurpose): string {
  if (status === "failed") return "Copy failed"
  const where = agentWhere(place)
  if (status === "copied" && where) return promptCopied(place)
  return `Copy Prompt: ${purpose(where)}`
}

// promptButtonTitle is the labeled button's tooltip: why it is disabled, or
// where to paste once copied for an agent elsewhere.
export function promptButtonTitle(place: AgentPlace, status: CopyStatus, disabledReason?: string): string | undefined {
  if (disabledReason) return disabledReason
  return status === "copied" && agentWhere(place) ? promptCopied(place) : undefined
}
