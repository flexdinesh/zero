import { CheckIcon, MessageSquareTextIcon, XIcon } from "lucide-react"

import { Button } from "../../components/ui/button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import type { AgentPlace } from "../../lib/agent-place.ts"
import { useClipboardCopy, type CopyStatus } from "../../lib/clipboard.ts"
import { useServerPlace } from "../projects/ServerPlaceProvider.tsx"
import {
  promptActionLabel, promptActionTitle, promptButtonText, promptButtonTitle, promptCopied, type PromptPurpose,
} from "./agent-prompt.ts"

interface CopyPromptProps {
  // text builds the prompt for where the agent runs.
  text(place: AgentPlace): string
  purpose: PromptPurpose
  // labeled is the empty view's outline button; otherwise the header icon.
  labeled?: boolean
  // copied keeps the labeled button reporting the copy while its view
  // waits for the agent (decision 0203); it can still copy again.
  copied?: boolean
  // onCopied follows a successful copy.
  onCopied?(): void
  // disabledReason keeps the control inert and says why.
  disabledReason?: string
}

// CopyPrompt copies a view's prompt for an agent (decision 0202): the
// Walkthroughs and Feedback headers, and the empty Walkthroughs view. The
// message icon is every copy meant for an agent; it checks in success or
// crosses in destructive, announced.
export function CopyPrompt({ text, purpose, labeled = false, copied = false, onCopied, disabledReason }: CopyPromptProps) {
  const { status: copyStatus, copy } = useClipboardCopy()
  const place = useServerPlace()
  const status: CopyStatus = copyStatus === "idle" && copied ? "copied" : copyStatus
  const onClick = () => {
    if (disabledReason) return
    void copy(text(place)).then((succeeded) => {
      if (succeeded) onCopied?.()
    })
  }
  const icon = status === "copied" ? <CheckIcon aria-hidden="true" /> : status === "failed" ? <XIcon aria-hidden="true" /> : <MessageSquareTextIcon aria-hidden="true" />
  return (
    <>
      {labeled
        ? <Button variant="outline" data-status={status} disabled={Boolean(disabledReason)} title={promptButtonTitle(place, status, disabledReason)} onClick={onClick}>
          {icon}{promptButtonText(place, status)}
        </Button>
        : <IconButton label={promptActionLabel(place)} title={promptActionTitle(place, copyStatus, purpose)} disabledReason={disabledReason}
          tone={copyStatus === "copied" ? "success" : copyStatus === "failed" ? "destructive" : "default"} data-status={copyStatus} icon={icon} onClick={onClick} />}
      <span className="visually-hidden" role="status">{copyStatus === "copied" ? promptCopied(place) : copyStatus === "failed" ? "Copy failed" : ""}</span>
    </>
  )
}
