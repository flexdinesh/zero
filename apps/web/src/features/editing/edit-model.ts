import type { EditBlock, PageData } from "@zero/contracts"

import type { RequestFailure } from "../../api/http.ts"

// Editing (decision 0196): an explicit Edit mode swaps Source for an editor
// over the working-tree file. Buffers live in memory only, keyed by project
// and path; a save names the revision its buffer started from, and the
// server refuses it when the file on disk moved on. Pure: the store, the
// hook, and the views share these decisions.

const blockReasons: Readonly<Record<Exclude<EditBlock, "">, string>> = {
  readOnlyRoot: "Opened read-only",
  unauthenticated: "Served without authentication",
  noPermission: "You don't have permission to write this file",
  readOnlyFileSystem: "Read-only file system",
  snapshot: "Commit snapshots can't be edited",
  binary: "Binary files can't be edited",
  tooLarge: "Too large to edit (over 4 MiB)",
  notUTF8: "Not UTF-8 text",
  mixedLineEndings: "Mixed line endings",
}

// editBlockReason says why a document cannot be edited, "" when it can.
export function editBlockReason(block: EditBlock): string {
  return block === "" ? "" : blockReasons[block]
}

// lockedRoot reports a block that covers the whole root, which the status
// bar marks with a lock.
export function lockedRoot(block: EditBlock): boolean {
  return block === "readOnlyRoot" || block === "unauthenticated"
}

export interface EditAvailability {
  // shown: the document has a file, so Edit shows.
  shown: boolean
  // reason disables Edit and says why; "" when it can be pressed.
  reason: string
}

// editAvailability decides the Edit button for a page. refused is a save's
// read-only refusal, which outranks what the page said.
export function editAvailability(page: PageData, refused = ""): EditAvailability {
  if (!page.hasFile || !page.documentType) return { shown: false, reason: "" }
  if (refused) return { shown: true, reason: refused }
  if (page.editable && !page.at) return { shown: true, reason: "" }
  const reason = editBlockReason(page.at ? "snapshot" : page.editBlocked)
  return { shown: true, reason: reason || "This file can't be edited" }
}

// LineSeparator is the line ending a buffer keeps: the file's own.
export type LineSeparator = "\n" | "\r\n"

// lineSeparator is the line ending of a file's text. The server refuses
// files that mix them, so one CRLF means every line ends in CRLF.
export function lineSeparator(text: string): LineSeparator {
  return text.includes("\r\n") ? "\r\n" : "\n"
}

// withLineSeparator ends pasted or dropped lines as the buffer's do, so a
// buffer never mixes line endings.
export function withLineSeparator(text: string, separator: LineSeparator): string {
  return text.replace(/\r\n|\r|\n/g, separator)
}

// indentUnitOf is what Tab inserts in a file: a tab where lines indent
// with tabs, else the narrowest indent of two or more spaces, else four
// spaces, as VS Code detects it.
export function indentUnitOf(text: string): string {
  let tabs = 0
  let spaced = 0
  let narrowest = Infinity
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.startsWith("\t")) tabs++
    const spaces = /^ +(?=\S)/.exec(line)?.[0].length ?? 0
    if (spaces >= 2) {
      spaced++
      narrowest = Math.min(narrowest, spaces)
    }
  }
  if (tabs > 0 && tabs >= spaced) return "\t"
  return " ".repeat(spaced > 0 ? Math.min(narrowest, 8) : 4)
}

// EditConflict is a change on disk the buffer did not start from: the file
// changed, or it was deleted.
export type EditConflict = "changed" | "deleted"

// EditProblem is a save that failed without a conflict: no answer (Retry),
// or the server's reason.
export type EditProblem = { kind: "unreachable" } | { kind: "failed"; reason: string }

export interface EditSession {
  project: string
  path: string
  // base is the revision the buffer started from, the base a save names.
  base: string
  // replaced is the base an own save replaced: a page still carrying it
  // was read before the save landed, and says nothing new.
  replaced: string
  // disk is the text at base, which tells a dirty buffer from a clean one.
  disk: string
  // generation counts loads of disk into the buffer: a new one replaces
  // the buffer's text.
  generation: number
  dirty: boolean
  saving: boolean
  conflict: EditConflict | null
  problem: EditProblem | null
  // refused is the server's reason a save was refused as read-only; the
  // buffer stays, Edit and Save turn off.
  refused: string
}

// editKey keys a buffer: its project and path.
export function editKey(project: string, path: string): string {
  return `${project}\n${path}`
}

// startEdit opens a buffer over a working-tree page.
export function startEdit(project: string, page: PageData): EditSession {
  return {
    project, path: page.selected, base: page.revision, replaced: "", disk: page.source, generation: 0,
    dirty: false, saving: false, conflict: null, problem: null, refused: "",
  }
}

// reloaded loads the disk's text into the buffer, dropping its changes.
function reloaded(session: EditSession, page: PageData): EditSession {
  return {
    ...session, base: page.revision, replaced: "", disk: page.source, generation: session.generation + 1,
    dirty: false, conflict: null, problem: null,
  }
}

// deleted reports a page that read the buffer's file and found none.
function deleted(page: PageData): boolean {
  return !page.hasFile && !page.projectUnavailable && page.error !== ""
}

// readDisk answers a fresh read of the buffer's file (decision 0196): a
// clean buffer quietly reloads, and ends when the file is gone; a dirty
// one keeps its text and raises a conflict. A save in flight, or a page
// read before an own save landed, changes nothing. null ends the session.
export function readDisk(session: EditSession, page: PageData): EditSession | null {
  if (page.selected !== session.path || page.at || session.saving) return session
  if (deleted(page)) {
    if (!session.dirty) return null
    return session.conflict === "deleted" ? session : { ...session, conflict: "deleted" }
  }
  if (!page.hasFile || page.binary || page.tooLarge) return session
  if (page.revision === session.replaced) return session
  if (page.revision === session.base) return session.conflict ? { ...session, conflict: null } : session
  if (!session.dirty) return reloaded(session, page)
  return session.conflict === "changed" ? session : { ...session, conflict: "changed" }
}

// takeTheirs drops the buffer for the disk's text; a deleted file ends it.
export function takeTheirs(session: EditSession, page: PageData): EditSession | null {
  if (deleted(page)) return null
  return reloaded(session, page)
}

export function saveStarted(session: EditSession): EditSession {
  return { ...session, saving: true, problem: null }
}

// saveSucceeded makes the saved text the buffer's base. The editor then
// compares its text with it again: typing during the save stays dirty.
export function saveSucceeded(session: EditSession, content: string, revision: string): EditSession {
  return {
    ...session, base: revision, replaced: session.base === revision ? session.replaced : session.base, disk: content,
    dirty: false, saving: false, conflict: null, problem: null,
  }
}

// saveFailed records why a save was refused: a conflict (409), a
// read-only refusal (403 readOnly), no answer, or another reason.
export function saveFailed(session: EditSession, failure: RequestFailure): EditSession {
  const done = { ...session, saving: false }
  if (failure.kind === "unreachable") return { ...done, problem: { kind: "unreachable" } }
  if (failure.kind === "rejected" && failure.code === "fileDeleted") return { ...done, conflict: "deleted" }
  if (failure.kind === "rejected" && (failure.code === "fileChanged" || failure.status === 409)) return { ...done, conflict: "changed" }
  if (failure.kind === "rejected" && failure.code === "readOnly") return { ...done, refused: failure.error }
  return { ...done, problem: { kind: "failed", reason: failure.kind === "rejected" ? failure.error : "the server sent an invalid response" } }
}

// EditBanner is what the bar over the editor reports, most pressing first.
export type EditBanner =
  | { kind: "refused"; text: string }
  | { kind: "changed"; text: string }
  | { kind: "deleted"; text: string }
  | { kind: "unreachable"; text: string }
  | { kind: "failed"; text: string }

function sentence(reason: string): string {
  const trimmed = reason.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

export function editBanner(session: EditSession): EditBanner | null {
  if (session.refused) return { kind: "refused", text: `Can't save: ${sentence(session.refused)} Your changes stay here until you leave Edit mode.` }
  if (session.conflict === "changed") return { kind: "changed", text: "Changed on disk since you started editing." }
  if (session.conflict === "deleted") return { kind: "deleted", text: "Deleted on disk." }
  if (session.problem?.kind === "unreachable") return { kind: "unreachable", text: "Couldn't save: the server didn't respond. Your changes are kept." }
  if (session.problem?.kind === "failed") return { kind: "failed", text: `Couldn't save: ${sentence(session.problem.reason)}` }
  return null
}

// saveBlocked says why Save is off, "" when it saves.
export function saveBlocked(session: EditSession): string {
  if (session.refused) return session.refused
  if (session.saving) return "Saving…"
  if (session.conflict === "changed") return "Changed on disk: keep yours or take theirs first"
  if (session.conflict === "deleted") return "Deleted on disk: save to recreate it or discard"
  return session.dirty ? "" : "No unsaved changes"
}

// discardPrompt asks before unsaved buffers are dropped, by Done or by
// closing their tabs.
export function discardPrompt(paths: readonly string[]): { title: string; detail: string } {
  const name = (path: string) => path.split("/").at(-1) || path
  if (paths.length === 1) {
    return { title: `Discard unsaved changes to ${name(paths[0] ?? "")}?`, detail: "Your changes will be lost." }
  }
  return { title: `Discard unsaved changes to ${paths.length} files?`, detail: `${paths.map(name).join(", ")}: your changes will be lost.` }
}
