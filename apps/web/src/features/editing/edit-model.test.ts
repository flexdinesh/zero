import assert from "node:assert/strict"
import test from "node:test"

import type { EditBlock, FileType, PageData } from "@zero/contracts"

import {
  discardPrompt, editAvailability, indentUnitOf, editBanner, editBlockReason, lineSeparator, lockedRoot, readDisk, saveBlocked, saveFailed, saveStarted,
  saveSucceeded, startEdit, takeTheirs, withLineSeparator, type EditSession,
} from "./edit-model.ts"

const documentType: FileType = {
  id: "markdown", label: "Markdown", extensions: [".md"], filenames: [], language: "markdown",
  previewKind: "markdown", previewLabel: "Preview", defaultMode: "preview", formattable: false,
}

const page: PageData = {
  roots: ["/work"], sessionKey: "/work", viewOnly: false, project: "/work", projectUnavailable: false, broad: false, rootName: "work", repository: "",
  identity: "", projectKind: "folder", branch: "", worktrees: 0, selected: "notes.md", at: "", content: "", source: "one\n", fileSize: 4,
  hasFile: true, error: "", documentType, navigationSupported: false, binary: false, tooLarge: false, previewDisabled: false,
  highlightDisabled: false, searchExcluded: false, previewError: "", editable: true, editBlocked: "", revision: "r1",
}

const gone: PageData = { ...page, hasFile: false, documentType: null, source: "", revision: "", error: "That file is unavailable." }

function session(overrides: Partial<EditSession> = {}): EditSession {
  return { ...startEdit("/work", page), ...overrides }
}

test("every block has its own reason, and only root-wide blocks lock the root", () => {
  const blocks: EditBlock[] = [
    "readOnlyRoot", "unauthenticated", "noPermission", "readOnlyFileSystem", "snapshot", "binary", "tooLarge", "notUTF8", "mixedLineEndings",
  ]
  const reasons = blocks.map(editBlockReason)
  assert.equal(new Set(reasons).size, blocks.length)
  assert.ok(reasons.every((reason) => reason !== ""))
  assert.equal(editBlockReason(""), "")
  assert.equal(editBlockReason("tooLarge"), "Too large to edit (over 4 MiB)")
  assert.deepEqual(blocks.filter(lockedRoot), ["readOnlyRoot", "unauthenticated"])
})

test("Edit shows for every file and is off with the reason when the server says so", () => {
  assert.deepEqual(editAvailability(page), { shown: true, reason: "" })
  assert.deepEqual(editAvailability({ ...page, hasFile: false, documentType: null }), { shown: false, reason: "" })
  assert.deepEqual(editAvailability({ ...page, editable: false, editBlocked: "binary", binary: true }),
    { shown: true, reason: "Binary files can't be edited" })
  assert.deepEqual(editAvailability({ ...page, editable: false, editBlocked: "noPermission" }),
    { shown: true, reason: "You don't have permission to write this file" })
  // A snapshot is never edited, whatever else the page says.
  assert.equal(editAvailability({ ...page, at: "a".repeat(40) }).reason, "Commit snapshots can't be edited")
  // A save's refusal outranks the page.
  assert.equal(editAvailability(page, "the root is read-only").reason, "the root is read-only")
  assert.equal(editAvailability({ ...page, editable: false }).reason, "This file can't be edited")
})

test("buffers keep the file's line ending, and pasted text takes it", () => {
  assert.equal(lineSeparator("a\nb\n"), "\n")
  assert.equal(lineSeparator("a\r\nb\r\n"), "\r\n")
  assert.equal(lineSeparator("one line"), "\n")
  assert.equal(withLineSeparator("a\nb\r\nc\rd", "\r\n"), "a\r\nb\r\nc\r\nd")
  assert.equal(withLineSeparator("a\r\nb\n", "\n"), "a\nb\n")
})

test("a clean buffer quietly reloads a change on disk", () => {
  const next = readDisk(session(), { ...page, source: "two\n", revision: "r2" })
  assert.ok(next)
  assert.equal(next.base, "r2")
  assert.equal(next.disk, "two\n")
  assert.equal(next.generation, 1)
  assert.equal(next.conflict, null)
})

test("a dirty buffer keeps its text and raises a conflict, which clears when the disk returns", () => {
  const dirty = session({ dirty: true })
  const changed = readDisk(dirty, { ...page, source: "two\n", revision: "r2" })
  assert.equal(changed?.conflict, "changed")
  assert.equal(changed?.generation, 0)
  assert.equal(changed?.base, "r1")
  assert.equal(readDisk(changed ?? dirty, page)?.conflict, null)
})

test("deletion ends a clean buffer and asks a dirty one", () => {
  assert.equal(readDisk(session(), gone), null)
  assert.equal(readDisk(session({ dirty: true }), gone)?.conflict, "deleted")
  // Recreated elsewhere with other text: still a conflict, now a change.
  assert.equal(readDisk(session({ dirty: true, conflict: "deleted" }), { ...page, revision: "r9" })?.conflict, "changed")
})

test("reads of other pages, during a save, or from before an own save change nothing", () => {
  const dirty = session({ dirty: true })
  assert.equal(readDisk(dirty, { ...page, selected: "other.md", revision: "r2" }), dirty)
  assert.equal(readDisk(dirty, { ...page, at: "a".repeat(40), revision: "r2" }), dirty)
  const saving = saveStarted(dirty)
  assert.equal(readDisk(saving, { ...page, revision: "r2" }), saving)
  const saved = saveSucceeded(saving, "one!\n", "r2")
  assert.equal(saved.replaced, "r1")
  assert.equal(readDisk(saved, page), saved)
  assert.equal(readDisk(saved, { ...page, revision: "r2" }), saved)
})

test("a save makes its text the base and clears what it answered", () => {
  const saved = saveSucceeded(saveStarted(session({ dirty: true, conflict: "changed", problem: { kind: "unreachable" } })), "new\n", "r3")
  assert.equal(saved.base, "r3")
  assert.equal(saved.disk, "new\n")
  assert.equal(saved.dirty, false)
  assert.equal(saved.saving, false)
  assert.equal(saved.conflict, null)
  assert.equal(saved.problem, null)
  assert.equal(editBanner(saved), null)
})

test("save failures become conflicts, a read-only refusal, or a retryable problem", () => {
  const dirty = saveStarted(session({ dirty: true }))
  const changed = saveFailed(dirty, { kind: "rejected", status: 409, error: "the file changed on disk", code: "fileChanged" })
  assert.equal(changed.conflict, "changed")
  assert.equal(changed.saving, false)
  assert.deepEqual(editBanner(changed), { kind: "changed", text: "Changed on disk since you started editing." })
  const removed = saveFailed(dirty, { kind: "rejected", status: 409, error: "the file was deleted", code: "fileDeleted" })
  assert.deepEqual(editBanner(removed), { kind: "deleted", text: "Deleted on disk." })
  const refused = saveFailed(dirty, { kind: "rejected", status: 403, error: "The root was opened read-only", code: "readOnly" })
  assert.equal(refused.refused, "The root was opened read-only")
  assert.equal(refused.dirty, true)
  assert.equal(editBanner(refused)?.kind, "refused")
  assert.equal(saveBlocked(refused), "The root was opened read-only")
  assert.equal(editAvailability(page, refused.refused).reason, "The root was opened read-only")
  const unreachable = saveFailed(dirty, { kind: "unreachable" })
  assert.equal(editBanner(unreachable)?.kind, "unreachable")
  const invalid = saveFailed(dirty, { kind: "rejected", status: 413, error: "the text is larger than 4 MiB", code: "" })
  assert.deepEqual(editBanner(invalid), { kind: "failed", text: "Couldn't save: the text is larger than 4 MiB." })
  const foreign = saveFailed(dirty, { kind: "rejected", status: 403, error: "Cross-origin writes are refused.", code: "foreignOrigin" })
  assert.deepEqual(editBanner(foreign), { kind: "failed", text: "Couldn't save: Cross-origin writes are refused." })
})

test("Take theirs reloads from disk, or ends a buffer whose file is gone", () => {
  const theirs = takeTheirs(session({ dirty: true, conflict: "changed" }), { ...page, source: "theirs\n", revision: "r4" })
  assert.equal(theirs?.disk, "theirs\n")
  assert.equal(theirs?.base, "r4")
  assert.equal(theirs?.dirty, false)
  assert.equal(theirs?.generation, 1)
  assert.equal(takeTheirs(session({ dirty: true }), gone), null)
})

test("Save is on only for unsaved changes without a conflict", () => {
  assert.equal(saveBlocked(session()), "No unsaved changes")
  assert.equal(saveBlocked(session({ dirty: true })), "")
  assert.equal(saveBlocked(saveStarted(session({ dirty: true }))), "Saving…")
  assert.match(saveBlocked(session({ dirty: true, conflict: "changed" })), /^Changed on disk/)
  assert.match(saveBlocked(session({ dirty: true, conflict: "deleted" })), /^Deleted on disk/)
})

test("discarding names the files it drops", () => {
  assert.deepEqual(discardPrompt(["docs/notes.md"]), { title: "Discard unsaved changes to notes.md?", detail: "Your changes will be lost." })
  assert.equal(discardPrompt(["a.md", "b/c.ts"]).title, "Discard unsaved changes to 2 files?")
  assert.match(discardPrompt(["a.md", "b/c.ts"]).detail, /^a\.md, c\.ts: /)
})

test("Tab indents as the file does", () => {
  assert.equal(indentUnitOf("func main() {\n\tprintln()\n}\n"), "\t")
  assert.equal(indentUnitOf("a:\n  b:\n    c: 1\n"), "  ")
  assert.equal(indentUnitOf("def f():\n    return 1\r\n"), "    ")
  assert.equal(indentUnitOf("# Notes\n\nNo indent.\n"), "    ")
  // A one-space continuation is alignment, not indentation.
  assert.equal(indentUnitOf("/*\n * doc\n */\n\tx\n"), "\t")
})
