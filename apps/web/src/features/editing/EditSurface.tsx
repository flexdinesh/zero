import { XIcon } from "lucide-react"

import { Button } from "../../components/ui/button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { Notice, StatusMessage } from "../../components/ui/notice.tsx"
import { ViewHeader } from "../../components/ui/view-header.tsx"
import type { DiffOptions } from "../source-control/diff-options.ts"
import { DeferredCompare, DeferredEditor } from "./DeferredEditing.tsx"
import { editBanner, editKey, type EditBanner } from "./edit-model.ts"
import type { Editing } from "./use-editing.ts"

interface EditSurfaceProps {
  editing: Editing
  language: string | null
  label: string
  wordWrap: boolean
  diffOptions: DiffOptions
  narrow: boolean
}

// EditSurface is Edit mode's pane (decision 0196): a bar for changes on disk
// and failed saves, the editor, and, from the bar's Compare, the buffer's
// diff against the disk in the editor's place.
export function EditSurface({ editing, language, label, wordWrap, diffOptions, narrow }: EditSurfaceProps) {
  const { session, compare } = editing
  if (!session) return null
  const banner = editBanner(session)
  return (
    <div className="edit-surface">
      {banner && <EditBannerBar banner={banner} busy={session.saving} comparing={compare !== null} editing={editing} />}
      {compare && (
        <section className="edit-compare" aria-label="Compare with disk">
          <ViewHeader className="edit-compare-header" title="Compare with disk"
            actions={<IconButton label="Back to editing" icon={<XIcon aria-hidden="true" />} onClick={editing.hideCompare} />}>
            <span className="edit-compare-sides">− on disk · + unsaved</span>
          </ViewHeader>
          <div className="edit-compare-body">
            {compare.kind === "loading" && <StatusMessage className="document-loading" role="status">Comparing with disk…</StatusMessage>}
            {compare.kind === "error" && <Notice tone="error" layout="bar">{compare.message}</Notice>}
            {compare.kind === "ready" && <DeferredCompare diff={compare.diff} options={diffOptions} narrow={narrow} />}
          </div>
        </section>
      )}
      <div className="edit-editor" hidden={compare !== null}>
        <DeferredEditor editKey={editKey(session.project, session.path)} disk={session.disk} generation={session.generation}
          language={language} label={label} wordWrap={wordWrap} focus={editing.focus} onDirty={editing.onDirty} />
      </div>
    </div>
  )
}

interface EditBannerBarProps {
  banner: EditBanner
  busy: boolean
  comparing: boolean
  editing: Editing
}

// EditBannerBar names what happened and offers its ways out.
function EditBannerBar({ banner, busy, comparing, editing }: EditBannerBarProps) {
  const tone = banner.kind === "refused" || banner.kind === "failed" ? "error" : "warning"
  return (
    <Notice tone={tone} layout="bar" role="alert" className="edit-banner" data-kind={banner.kind}>
      <span className="edit-banner-text">{banner.text}</span>
      {banner.kind === "changed" && (
        <span className="edit-banner-actions">
          {!comparing && <Button size="sm" variant="outline" disabled={busy} onClick={editing.showCompare}>Compare</Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={editing.keepMine}>Keep mine</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={editing.takeTheirs}>Take theirs</Button>
        </span>
      )}
      {banner.kind === "deleted" && (
        <span className="edit-banner-actions">
          <Button size="sm" variant="outline" disabled={busy} onClick={editing.recreate}>Save to recreate</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={editing.discard}>Discard</Button>
        </span>
      )}
      {banner.kind === "unreachable" && (
        <span className="edit-banner-actions">
          <Button size="sm" variant="outline" disabled={busy} onClick={editing.save}>Retry</Button>
        </span>
      )}
    </Notice>
  )
}
