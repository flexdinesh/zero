import assert from "node:assert/strict"
import test from "node:test"

import type { ChangedFile, ChangesResponse, CommitState, StageState } from "@zero/contracts"
import { holdsMessage, blockNotice, canCommit, combinedStage, commitHint, commitLabel, elapsed, listedChanges, outputTail, stageBlocked, stagingOf } from "./commit-model.ts"

function file(path: string, stage: StageState): ChangedFile {
  return { path, status: "modified", stage }
}

function changes(files: ChangedFile[], rest: Partial<ChangesResponse> = {}): ChangesResponse {
  return { repository: true, branch: "main", files, stagedOnly: [], staged: files.filter((one) => one.stage !== "none").length, stagedRevision: "r", truncated: false, warnings: [], ...rest }
}

function state(rest: Partial<CommitState>): CommitState {
  return { blocked: "", branch: "main", head: "a", message: "", pushed: false, running: false, seconds: 0, last: null, ...rest }
}

test("pending requests show at once and count", () => {
  const list = changes([file("a", "none"), file("b", "all"), file("c", "partial")])
  const settled = stagingOf(list, new Map())
  assert.equal(settled.count, 2)
  assert.equal(settled.allStaged, false)
  const pending = stagingOf(list, new Map([["a", true], ["b", false], ["c", true]]))
  assert.deepEqual([...pending.stages], [["a", "all"], ["b", "none"], ["c", "all"]])
  assert.equal(pending.count, 2)
  assert.equal(stagingOf(list, new Map([["a", true], ["c", true]])).allStaged, true)
})

test("changes only the index holds count and list, but never twice", () => {
  const list = changes([file("a", "all")], { stagedOnly: [file("gone", "partial")], staged: 2 })
  assert.equal(stagingOf(list, new Map()).stages.get("gone"), "partial")
  assert.equal(stagingOf(list, new Map([["gone", false]])).count, 1)
  const listed = listedChanges(list.files, [...list.stagedOnly, file("a", "partial")])
  assert.deepEqual(listed.files.map((one) => one.path), ["a", "gone"])
  assert.deepEqual([...listed.indexOnly], ["gone"])
})

test("a truncated list counts every staged file and is never all staged", () => {
  const staging = stagingOf(changes([file("a", "all")], { staged: 9000, truncated: true }), new Map())
  assert.equal(staging.count, 9000)
  assert.equal(staging.allStaged, false)
  assert.deepEqual(stagingOf(null, new Map()), { stages: new Map(), count: 0, allStaged: false })
})

test("a folder is mixed unless all its files agree", () => {
  assert.equal(combinedStage(["all", "all"]), "all")
  assert.equal(combinedStage(["none", "none"]), "none")
  assert.equal(combinedStage(["all", "none"]), "partial")
  assert.equal(combinedStage(["partial"]), "partial")
})

test("the button says what it takes and needs a message and something staged", () => {
  assert.equal(commitLabel({ amend: false, busy: false, staged: 0 }), "Commit")
  assert.equal(commitLabel({ amend: false, busy: false, staged: 1 }), "Commit 1 File")
  assert.equal(commitLabel({ amend: false, busy: false, staged: 4 }), "Commit 4 Files")
  assert.equal(commitLabel({ amend: true, busy: false, staged: 4 }), "Amend Last Commit")
  assert.equal(commitLabel({ amend: true, busy: true, staged: 4 }), "Committing…")
  assert.equal(canCommit({ amend: false, message: "fix", staged: 0 }), false)
  assert.equal(canCommit({ amend: false, message: " \n", staged: 2 }), false)
  assert.equal(canCommit({ amend: false, message: "fix", staged: 2 }), true)
  assert.equal(canCommit({ amend: true, message: "fix", staged: 0 }), true)
})

test("the hint asks for a message, then warns about a long subject only", () => {
  assert.equal(commitHint("", "Ctrl+Enter"), "Enter a message")
  assert.equal(commitHint("fix\n\n" + "x".repeat(200), "Ctrl+Enter"), "Ctrl+Enter")
  assert.equal(commitHint("x".repeat(72), "Ctrl+Enter"), "Ctrl+Enter")
  assert.equal(commitHint("x".repeat(73), "Ctrl+Enter"), "Subject is 73 characters")
})

test("a missing author blocks commits but not staging", () => {
  assert.equal(stageBlocked(state({ blocked: "noIdentity" })), "")
  assert.equal(blockNotice("noIdentity")?.commands.length, 2)
  assert.match(stageBlocked(state({ blocked: "readOnlyRoot" })), /--read-only/)
  assert.equal(stageBlocked(state({ running: true })), "A commit is running")
  assert.equal(stageBlocked(null), "")
  assert.equal(blockNotice(""), null)
})

test("a running commit shows its time", () => {
  assert.equal(elapsed(4), "4 s")
  assert.equal(elapsed(125), "2 min 5 s")
})

test("output keeps its last lines", () => {
  assert.deepEqual(outputTail("a\nb\nc\n", 2), { text: "b\nc", cut: true })
  assert.deepEqual(outputTail("a\nb", 2), { text: "a\nb", cut: false })
})

test("a commit holds the draft it was made from, trailers aside", () => {
  assert.equal(holdsMessage("fix: a", "fix: a\n"), true)
  assert.equal(holdsMessage("fix: a\n\nSigned-off-by: Z <z@example.com>", "fix: a"), true)
  assert.equal(holdsMessage("fix: ab", "fix: a"), false)
  assert.equal(holdsMessage("fix: a", ""), false)
})
