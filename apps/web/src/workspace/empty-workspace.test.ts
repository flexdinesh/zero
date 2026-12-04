import assert from "node:assert/strict"
import test from "node:test"

import { emptyWorkspace, type EmptyWorkspaceInput } from "./empty-workspace.ts"

const base: EmptyWorkspaceInput = {
  view: "feedback", mobile: false, searchPattern: "", searchFiles: 0, changes: 0, repository: true, walkthroughs: null, feedbackThreads: null,
}

// The pane says a view is empty the way the view does: Walkthroughs and
// Feedback both lead with "No … yet" until something exists (decision 0202).
test("an empty view's pane says nothing is there yet", () => {
  assert.equal(emptyWorkspace({ ...base, view: "walkthroughs", walkthroughs: 0 }).heading, "No walkthroughs yet")
  assert.deepEqual(emptyWorkspace({ ...base, feedbackThreads: 0 }), {
    heading: "No feedback yet", hint: "Comment on lines in a diff or file to start a review.", action: null,
  })
})

test("feedback with threads, or not yet read, points at its threads", () => {
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: 3 }).heading, "Review feedback")
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: null }).heading, "Review feedback")
  assert.equal(emptyWorkspace({ ...base, feedbackThreads: 0, mobile: true }).action, "show-view")
})
