import assert from "node:assert/strict"
import test from "node:test"

import { emptyWorkspace, type EmptyWorkspaceInput } from "./empty-workspace.ts"

const base: EmptyWorkspaceInput = {
  view: "feedback", mobile: false, searchPattern: "", searchFiles: 0, changes: 0, repository: true, walkthroughs: null, feedbackThreads: null, viewOnly: false,
}

// An empty Walkthroughs or Feedback view's pane teaches the feature: what
// it gives, with an example and its steps (decision 0203).
test("an empty view's pane teaches what the feature gives", () => {
  const walkthroughs = emptyWorkspace({ ...base, view: "walkthroughs", walkthroughs: 0 })
  assert.equal(walkthroughs.heading, "Let your agent walk you through code")
  assert.equal(walkthroughs.teach, "walkthroughs")
  const feedback = emptyWorkspace({ ...base, feedbackThreads: 0 })
  assert.equal(feedback.heading, "Review code with your agent")
  assert.equal(feedback.teach, "feedback")
  assert.equal(feedback.action, null)
})

test("a view with something in it, or not yet read, teaches nothing", () => {
  assert.equal(emptyWorkspace({ ...base, view: "walkthroughs", walkthroughs: 2 }).teach, undefined)
  assert.equal(emptyWorkspace({ ...base, view: "walkthroughs", walkthroughs: null }).teach, undefined)
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: 3 }).teach, undefined)
  assert.equal(emptyWorkspace({ ...base, view: "browser" }).teach, undefined)
})

test("feedback with threads, or not yet read, points at its threads", () => {
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: 3 }).heading, "Review feedback")
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: null }).heading, "Review feedback")
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: 0, mobile: true }).action, "show-view")
})

test("a view only server offers no comments", () => {
  const feedback = emptyWorkspace({ ...base, feedbackThreads: 0, viewOnly: true })
  assert.equal(feedback.teach, undefined)
  assert.match(feedback.hint, /view only/)
  assert.doesNotMatch(feedback.hint, /comment/i)
})
