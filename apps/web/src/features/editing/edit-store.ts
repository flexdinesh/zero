import { useEffect, useSyncExternalStore } from "react"

import type { EditSession } from "./edit-model.ts"

// The window's buffers (decision 0196): in memory only, keyed by editKey,
// so they outlive tab and project switches and never reach storage.

let sessions: ReadonlyMap<string, EditSession> = new Map()
const listeners = new Set<() => void>()

function publish(next: ReadonlyMap<string, EditSession>) {
  sessions = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const editSessions = {
  get(key: string): EditSession | undefined {
    return sessions.get(key)
  },
  // update replaces key's session with what change makes of it; null ends
  // it. Returning the same session changes nothing.
  update(key: string, change: (session: EditSession | undefined) => EditSession | null | undefined) {
    const current = sessions.get(key)
    const next = change(current)
    if (next === current || (next == null && current === undefined)) return
    const copy = new Map(sessions)
    if (next == null) copy.delete(key)
    else copy.set(key, next)
    publish(copy)
  },
  anyDirty(): boolean {
    for (const session of sessions.values()) if (session.dirty) return true
    return false
  },
}

// useEditSessions is every open buffer.
export function useEditSessions(): ReadonlyMap<string, EditSession> {
  return useSyncExternalStore(subscribe, () => sessions)
}

// useUnsavedGuard asks before the page unloads while any buffer has
// unsaved changes.
export function useUnsavedGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const guard = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", guard)
    return () => window.removeEventListener("beforeunload", guard)
  }, [dirty])
}
