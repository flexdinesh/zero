import { useCallback, useSyncExternalStore } from "react"

import { isRecord } from "../../api/http.ts"
import { installStorageKey } from "../../lib/storage-key.ts"

// Commit message drafts and the sign-off choice, by project, remembered in
// this browser under zero-commit-drafts (decision 0209). Storage failures
// never throw; the draft then lasts for the page's session.

export const DRAFT_STORAGE_KEY = installStorageKey("-commit-drafts")
const maxDrafts = 50

export interface CommitDraft {
  message: string
  signOff: boolean
  // amend is the commit an amend replaces, "" for a new commit. It is never
  // stored, and another HEAD turns it off.
  amend: string
}

export type StoredDrafts = Readonly<Record<string, Pick<CommitDraft, "message" | "signOff">>>

const emptyDraft: CommitDraft = { message: "", signOff: false, amend: "" }

// parseDrafts keeps every well-formed draft of untrusted stored data.
export function parseDrafts(value: unknown): StoredDrafts {
  if (!isRecord(value)) return {}
  const drafts: Record<string, Pick<CommitDraft, "message" | "signOff">> = {}
  for (const [project, draft] of Object.entries(value)) {
    if (project === "__proto__" || !isRecord(draft) || typeof draft.message !== "string") continue
    drafts[project] = { message: draft.message, signOff: draft.signOff === true }
  }
  return drafts
}

// withDraft stores a project's draft last, dropping an empty one and the
// oldest past the limit.
export function withDraft(drafts: StoredDrafts, project: string, draft: CommitDraft): StoredDrafts {
  const { [project]: _previous, ...rest } = drafts
  if (!draft.message && !draft.signOff) return rest
  return Object.fromEntries([...Object.entries(rest).slice(-(maxDrafts - 1)), [project, { message: draft.message, signOff: draft.signOff }]])
}

function stored(): StoredDrafts {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY)
    return raw ? parseDrafts(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

const drafts = new Map<string, CommitDraft>()
const listeners = new Set<() => void>()

export function commitDraft(project: string): CommitDraft {
  let draft = drafts.get(project)
  if (!draft) {
    const saved = stored()
    draft = Object.hasOwn(saved, project) ? { ...emptyDraft, ...saved[project] } : emptyDraft
    drafts.set(project, draft)
  }
  return draft
}

export function updateCommitDraft(project: string, change: Partial<CommitDraft>): void {
  const draft = { ...commitDraft(project), ...change }
  drafts.set(project, draft)
  try {
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(withDraft(stored(), project, draft)))
  } catch {
    // The draft still lasts for this session.
  }
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useCommitDraft(project: string): CommitDraft {
  return useSyncExternalStore(subscribe, useCallback(() => commitDraft(project), [project]))
}
