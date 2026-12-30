import assert from "node:assert/strict"
import test from "node:test"

import { folderDecoration } from "./folder-decoration.ts"

// Decision 0206: an unread folder's row says it is not scanned, then
// scanning, then a failure that opening again retries.
test("an unread folder's row notes its read; a read folder notes nothing", () => {
  assert.deepEqual(folderDecoration(true, undefined), { text: "…", title: "Not scanned yet. Open to scan." })
  assert.deepEqual(folderDecoration(true, "loading"), { text: "Scanning…" })
  assert.deepEqual(folderDecoration(true, "failed"), { text: "Couldn't scan", title: "Couldn't scan this folder. Open it again to retry." })
  assert.equal(folderDecoration(false, undefined), null)
  assert.equal(folderDecoration(false, "failed"), null)
})
