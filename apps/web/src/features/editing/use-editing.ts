import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import type { DiffResponse, PageData } from "@zero/contracts"

import { isAbort, RequestError, type RequestFailure } from "../../api/http.ts"
import type { ConfirmRequest } from "../../components/ui/confirm-dialog.tsx"
import type { LineRange } from "../../lib/line-selection.ts"
import { isTextField } from "../../lib/select-all.ts"
import type { WorkspaceTab } from "../../workspace/workspace-tabs.ts"
import { bufferText, forgetBuffer } from "./DeferredEditing.tsx"
import { bufferDiff, readDiskPage, saveDocument } from "./edit-data.ts"
import {
  discardPrompt, editAvailability, editKey, readDisk, saveBlocked, saveFailed, saveStarted, saveSucceeded, startEdit, takeTheirs,
  type EditAvailability, type EditSession,
} from "./edit-model.ts"
import { editSessions, useEditSessions, useUnsavedGuard } from "./edit-store.ts"

const mac = typeof navigator !== "undefined" && navigator.platform.includes("Mac")

// CompareState is the buffer's diff against the disk, as the server read it.
export type CompareState =
  | { kind: "loading" }
  | { kind: "ready"; diff: DiffResponse }
  | { kind: "error"; message: string }

export interface EditPrompt {
  request: ConfirmRequest
  confirm(): void
}

interface UseEditingOptions {
  project: string
  // page is the page on screen; routed is each freshly read page, which
  // tells buffers about the disk.
  page: PageData
  routed: PageData | null
  // documentShown: the active tab shows the page's working-tree document.
  documentShown: boolean
  lineRange: LineRange | null
  reread(): void
  // pin keeps the active tab open: editing never happens in a preview tab.
  pin(): void
  // showSource leaves Edit mode for Source.
  showSource(): void
  focusPane(): void
}

export interface Editing {
  // session is the page's buffer while Edit mode shows it.
  session: EditSession | null
  availability: EditAvailability
  focus: { id: number; line: number | null }
  compare: CompareState | null
  prompt: EditPrompt | null
  enter(): void
  done(): void
  save(): void
  keepMine(): void
  takeTheirs(): void
  recreate(): void
  discard(): void
  showCompare(): void
  hideCompare(): void
  onDirty(dirty: boolean): void
  // dirty reports a tab with unsaved changes.
  dirty(tab: WorkspaceTab): boolean
  // close ends the buffers of closing tabs, asking first when any has
  // unsaved changes; proceed closes them.
  close(tabs: readonly WorkspaceTab[], proceed: () => void): void
  answerPrompt(confirmed: boolean): void
}

// useEditing is the workspace's Edit mode (decision 0196): entering and
// leaving it, saving, and answering changes on disk.
export function useEditing({ project, page, routed, documentShown, lineRange, reread, pin, showSource, focusPane }: UseEditingOptions): Editing {
  const sessions = useEditSessions()
  const key = editKey(project, page.selected)
  const session = (documentShown && !page.at && page.selected ? sessions.get(key) : undefined) ?? null
  const availability = editAvailability(page, session?.refused)
  const [focus, setFocus] = useState<{ id: number; line: number | null }>({ id: 0, line: null })
  const [compare, setCompare] = useState<{ key: string; state: CompareState } | null>(null)
  const compareRequest = useRef<AbortController | null>(null)
  const [prompt, setPrompt] = useState<EditPrompt | null>(null)
  let anyDirty = false
  for (const entry of sessions.values()) anyDirty ||= entry.dirty
  useUnsavedGuard(anyDirty)

  // Each read of a file tells its buffer what the disk holds.
  useEffect(() => {
    if (!routed || routed.at || !routed.selected) return
    const read = editKey(project, routed.selected)
    editSessions.update(read, (current) => {
      if (!current) return current
      const next = readDisk(current, routed)
      if (next === null) forgetBuffer(read)
      return next
    })
  }, [project, routed])

  const end = useCallback((ending: string) => {
    editSessions.update(ending, () => null)
    forgetBuffer(ending)
  }, [])

  // write saves the buffer of path against base; its session is already
  // marked saving.
  const write = useCallback(async (writing: string, path: string, base: string) => {
    const content = bufferText(writing)
    if (content === null) {
      editSessions.update(writing, (current) => current && { ...current, saving: false })
      return
    }
    try {
      const saved = await saveDocument({ project, path, baseRevision: base, content })
      editSessions.update(writing, (current) => current && saveSucceeded(current, content, saved.revision))
      reread()
    } catch (error: unknown) {
      const failure: RequestFailure = error instanceof RequestError ? error.failure : { kind: "unreachable" }
      editSessions.update(writing, (current) => current && saveFailed(current, failure))
    }
  }, [project, reread])

  // begin marks key's buffer saving and returns it, or null when it is
  // missing or already saving.
  const begin = useCallback((writing: string): EditSession | null => {
    const current = editSessions.get(writing)
    if (!current || current.saving) return null
    editSessions.update(writing, (entry) => entry && saveStarted(entry))
    return current
  }, [])

  const save = useCallback(() => {
    const current = editSessions.get(key)
    if (!current || saveBlocked(current)) return
    if (begin(key)) void write(key, current.path, current.base)
  }, [begin, key, write])

  // keepMine saves over the disk's current text: its revision is read
  // again, and a newer change raises the conflict again.
  const keepMine = useCallback(() => {
    const current = begin(key)
    if (!current) return
    void (async () => {
      const disk = await readDiskPage(project, current.path, new AbortController().signal)
      if (!disk) editSessions.update(key, (entry) => entry && saveFailed(entry, { kind: "unreachable" }))
      else if (!disk.hasFile) editSessions.update(key, (entry) => entry && { ...entry, saving: false, conflict: "deleted" })
      else await write(key, current.path, disk.revision)
    })()
  }, [begin, key, project, write])

  // recreate saves a deleted file again: an empty base.
  const recreate = useCallback(() => {
    const current = begin(key)
    if (current) void write(key, current.path, "")
  }, [begin, key, write])

  const takeDisk = useCallback(() => {
    const current = editSessions.get(key)
    if (!current || current.saving) return
    void (async () => {
      const disk = await readDiskPage(project, current.path, new AbortController().signal)
      if (!disk) {
        editSessions.update(key, (entry) => entry && saveFailed(entry, { kind: "unreachable" }))
        return
      }
      editSessions.update(key, (entry) => {
        const next = entry && takeTheirs(entry, disk)
        if (next === null) forgetBuffer(key)
        return next
      })
      reread()
    })()
  }, [key, project, reread])

  const finish = useCallback(() => {
    end(key)
    compareRequest.current?.abort()
    setCompare(null)
    showSource()
    focusPane()
  }, [end, focusPane, key, showSource])

  const done = useCallback(() => {
    const current = editSessions.get(key)
    if (!current) return
    if (!current.dirty) {
      finish()
      return
    }
    setPrompt({ request: { ...discardPrompt([current.path]), confirmLabel: "Discard", tone: "destructive" }, confirm: finish })
  }, [finish, key])

  const enter = useCallback(() => {
    if (!documentShown || !availability.shown || availability.reason) return
    editSessions.update(key, (current) => current ?? startEdit(project, page))
    pin()
    setFocus((current) => ({ id: current.id + 1, line: lineRange?.start ?? null }))
  }, [availability, documentShown, key, lineRange, page, pin, project])

  const showCompare = useCallback(() => {
    const current = editSessions.get(key)
    const content = bufferText(key)
    if (!current || content === null) return
    compareRequest.current?.abort()
    const controller = new AbortController()
    compareRequest.current = controller
    setCompare({ key, state: { kind: "loading" } })
    bufferDiff({ project, path: current.path, content }, controller.signal).then(
      (diff) => { if (!controller.signal.aborted) setCompare({ key, state: { kind: "ready", diff } }) },
      (error: unknown) => {
        if (isAbort(error) || controller.signal.aborted) return
        setCompare({ key, state: { kind: "error", message: error instanceof Error ? error.message : "Couldn't compare with disk." } })
      },
    )
  }, [key, project])

  const hideCompare = useCallback(() => {
    compareRequest.current?.abort()
    setCompare(null)
  }, [])

  const onDirty = useCallback((dirty: boolean) => {
    editSessions.update(key, (current) => current && current.dirty !== dirty ? { ...current, dirty } : current)
  }, [key])

  const dirty = useCallback((tab: WorkspaceTab) => tab.kind === "document" && !tab.at
    && sessions.get(editKey(project, tab.path))?.dirty === true, [project, sessions])

  const close = useCallback((tabs: readonly WorkspaceTab[], proceed: () => void) => {
    const keys = tabs.flatMap((tab) => tab.kind === "document" && !tab.at ? [editKey(project, tab.path)] : [])
    const unsaved = keys.flatMap((entry) => {
      const current = editSessions.get(entry)
      return current?.dirty ? [current.path] : []
    })
    const closeAll = () => {
      for (const entry of keys) end(entry)
      proceed()
    }
    if (unsaved.length === 0) closeAll()
    else setPrompt({ request: { ...discardPrompt(unsaved), confirmLabel: "Discard", tone: "destructive" }, confirm: closeAll })
  }, [end, project])

  const answerPrompt = useCallback((confirmed: boolean) => {
    const answered = prompt
    setPrompt(null)
    if (confirmed) answered?.confirm()
  }, [prompt])

  // Ctrl/Cmd+S saves while editing, never the browser's Save Page; E edits
  // from the document outside text fields.
  const keys = useRef({ editing: false, save, enter })
  useLayoutEffect(() => { keys.current = { editing: session !== null, save, enter } })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey) return
      const command = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
      if (keys.current.editing && command && !event.shiftKey && event.key.toLowerCase() === "s") {
        event.preventDefault()
        keys.current.save()
        return
      }
      if (keys.current.editing || event.key !== "e" || event.metaKey || event.ctrlKey || event.shiftKey) return
      const target = event.target
      if (isTextField(target) || document.querySelector("dialog[open]")) return
      // Keys in the sidebar stay its own, such as the tree's type-ahead.
      if (target instanceof Element && target !== document.body && !target.closest(".workspace")) return
      event.preventDefault()
      keys.current.enter()
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [])

  const shownCompare = compare && compare.key === key && session?.conflict === "changed" ? compare.state : null

  return {
    session, availability, focus, compare: shownCompare, prompt, enter, done, save, keepMine, takeTheirs: takeDisk, recreate,
    discard: finish, showCompare, hideCompare, onDirty, dirty, close, answerPrompt,
  }
}
