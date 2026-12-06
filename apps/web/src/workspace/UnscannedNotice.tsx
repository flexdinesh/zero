import { cn } from "cn"
import { Fragment } from "react"

import { Button } from "../components/ui/button.tsx"
import { StatusMessage } from "../components/ui/notice.tsx"
import type { NoticePart } from "./unscanned-model.ts"

interface UnscannedNoticeProps {
  // parts are the notice's text; code parts name paths.
  parts: readonly NoticePart[]
  // onScanAll scans the rest of the project.
  onScanAll(): void
  className?: string
}

// UnscannedNotice is the quiet line a view that covers files shows while
// the scan left folders unread (decision 0206): what it leaves out, then a
// link-style Scan all.
export function UnscannedNotice({ parts, onScanAll, className }: UnscannedNoticeProps) {
  return (
    <StatusMessage className={cn("unscanned-notice", className)}>
      {parts.map((part, index) => part.code
        ? <code key={index}>{part.text}</code>
        : <Fragment key={index}>{part.text}</Fragment>)}
      {" "}
      <Button variant="link" size="inline" onClick={onScanAll}>Scan all</Button>
    </StatusMessage>
  )
}
