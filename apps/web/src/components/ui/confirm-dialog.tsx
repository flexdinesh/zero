import { useEffect, useId, useRef, useState } from "react"

import { Button } from "./button.tsx"
import { DialogShell } from "./dialog-shell.tsx"

export interface ConfirmRequest {
  title: string
  detail: string
  // confirmLabel names the action, never "OK".
  confirmLabel: string
  // cancelLabel is "Cancel" unless the question reads better with another.
  cancelLabel?: string
  tone?: "primary" | "destructive"
}

interface ConfirmDialogProps {
  // request opens the dialog; null closes it.
  request: ConfirmRequest | null
  onConfirm(): void
  onCancel(): void
}

// ConfirmDialog asks before an action that loses work, as VS Code's modal
// does. Cancel takes focus, so Enter keeps the work; Escape cancels. Focus
// returns where it was unless the action moved it.
export function ConfirmDialog({ request, onConfirm, onCancel }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const returnFocus = useRef<HTMLElement | null>(null)
  // The last request stays shown while the dialog closes.
  const [last, setLast] = useState(request)
  if (request && request !== last) setLast(request)
  const titleId = useId()
  const detailId = useId()
  const open = request !== null

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      element.showModal()
    } else if (!open && element.open) {
      element.close()
      const target = returnFocus.current
      returnFocus.current = null
      if (target?.isConnected && (document.activeElement === document.body || document.activeElement === null)) target.focus({ preventScroll: true })
    }
  }, [open])

  const current = request ?? last
  return (
    <DialogShell ref={dialog} variant="alert" role="alertdialog" aria-labelledby={titleId} aria-describedby={detailId}
      onCancel={(event) => {
        event.preventDefault()
        onCancel()
      }}>
      {current && (
        <div className="ui-confirm">
          <h2 id={titleId} className="ui-confirm-title">{current.title}</h2>
          <p id={detailId} className="ui-confirm-detail">{current.detail}</p>
          <div className="ui-confirm-actions">
            <Button variant="outline" autoFocus onClick={onCancel}>{current.cancelLabel ?? "Cancel"}</Button>
            <Button variant={current.tone ?? "primary"} onClick={onConfirm}>{current.confirmLabel}</Button>
          </div>
        </div>
      )}
    </DialogShell>
  )
}
