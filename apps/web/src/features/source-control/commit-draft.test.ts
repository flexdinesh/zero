import assert from "node:assert/strict"
import test from "node:test"

import { parseDrafts, withDraft, type StoredDrafts } from "./commit-draft.ts"

test("stored drafts keep only well-formed entries", () => {
  assert.deepEqual(parseDrafts(null), {})
  assert.deepEqual(parseDrafts({ "/a": { message: "fix", signOff: true, amend: "x" }, "/b": { message: 1 }, "/c": "text" }), { "/a": { message: "fix", signOff: true } })
})

test("a draft never stores its amend, an empty one is dropped, and the oldest leave first", () => {
  const draft = { message: "fix", signOff: false, amend: "abc" }
  assert.deepEqual(withDraft({}, "/a", draft), { "/a": { message: "fix", signOff: false } })
  assert.deepEqual(withDraft({ "/a": { message: "fix", signOff: false } }, "/a", { message: "", signOff: false, amend: "" }), {})
  let drafts: StoredDrafts = {}
  for (let index = 0; index < 60; index++) drafts = withDraft(drafts, `/${index}`, draft)
  assert.equal(Object.keys(drafts).length, 50)
  assert.equal(Object.hasOwn(drafts, "/0"), false)
  assert.equal(Object.hasOwn(drafts, "/59"), true)
})
