import { PencilIcon } from "lucide-react"

import { IconButton } from "../../components/ui/icon-button.tsx"
import { SegmentedControl, SegmentedItem } from "../../components/ui/segmented-control.tsx"
import { saveShortcutLabel } from "../../workspace/shortcut-labels.ts"
import { saveBlocked, type EditAvailability, type EditSession } from "./edit-model.ts"

// EditButton sits beside the view toggle for every file (decision 0196):
// off, with the reason as its tooltip, where the file cannot be edited.
export function EditButton({ availability, onEdit }: { availability: EditAvailability; onEdit(): void }) {
  if (!availability.shown) return null
  return (
    <IconButton className="edit-button" size="bar" label="Edit" title="Edit (E)" aria-keyshortcuts="e"
      disabledReason={availability.reason || undefined} icon={<PencilIcon aria-hidden="true" />} onClick={onEdit} />
  )
}

// EditToolbar takes the view toggle's place in Edit mode: what the tab is
// doing, whether it has unsaved changes, Save, and Done (back to Source).
export function EditToolbar({ session, onSave, onDone }: { session: EditSession; onSave(): void; onDone(): void }) {
  const blocked = saveBlocked(session)
  return (
    <div className="edit-toolbar">
      <span className="edit-state" data-dirty={session.dirty || undefined}>
        <span className="edit-state-label">{session.saving ? "Saving…" : "Editing"}</span>
        {session.dirty && <span className="edit-dirty" title="Unsaved changes"><span className="visually-hidden">, unsaved changes</span></span>}
      </span>
      <SegmentedControl className="document-mode-toggle edit-actions" aria-label="Edit actions">
        <SegmentedItem aria-disabled={blocked ? true : undefined} aria-busy={session.saving || undefined}
          aria-keyshortcuts="Control+S Meta+S" title={blocked || `Save (${saveShortcutLabel})`}
          onClick={() => { if (!blocked) onSave() }}>
          Save
        </SegmentedItem>
        <SegmentedItem title="Done: back to Source" onClick={onDone}>Done</SegmentedItem>
      </SegmentedControl>
    </div>
  )
}
