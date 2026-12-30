import assert from "node:assert/strict"
import test from "node:test"

import { fileCountLabel, foldersNotScanned, noticeText, pointedFolders, searchNotice, stoppedScanning } from "./unscanned-model.ts"

// Decision 0206: views that cover files say how many folders the scan left
// unread, with one vocabulary: "not scanned".
test("counts read as folders not scanned, and the status bar adds them to its files", () => {
  assert.equal(foldersNotScanned(1), "1 folder not scanned")
  assert.equal(foldersNotScanned(1204), "1,204 folders not scanned")
  assert.equal(fileCountLabel(16, 0), "16 files")
  assert.equal(fileCountLabel(1, 0), "1 file")
  assert.equal(fileCountLabel(50000, 3), "50,000 files · 3 not scanned")
})

test("the status bar's popover names the budget, or the depth limit once it is lifted", () => {
  assert.equal(stoppedScanning(50000),
    "Zero stopped scanning at 50,000 entries to stay fast. Open a folder in the Explorer to scan it, or scan everything now.")
  assert.equal(stoppedScanning(0), "Zero stopped scanning at the depth limit. Open a folder in the Explorer to scan it.")
})

const folders = ["apps/foo", "apps/web", "docs", "vendor-tools"]

test("an include scope points into the unread folders its literal prefix reaches", () => {
  assert.deepEqual(pointedFolders("apps/foo/**", folders), ["apps/foo"])
  assert.deepEqual(pointedFolders("apps/foo", folders), ["apps/foo"])
  assert.deepEqual(pointedFolders("./apps/foo/src/*.ts", folders), ["apps/foo"])
  assert.deepEqual(pointedFolders("apps/**", folders), ["apps/foo", "apps/web"])
  assert.deepEqual(pointedFolders("APPS/W*", folders), ["apps/web"])
  assert.deepEqual(pointedFolders("docs/*.md, src/**", folders), ["docs"])
  assert.deepEqual(pointedFolders("*.ts, **/docs, {apps,docs}/**", folders), [])
  assert.deepEqual(pointedFolders("", folders), [])
  assert.deepEqual(pointedFolders("src/**", folders), [])
  assert.deepEqual(pointedFolders("vendor/**", folders), [])
})

test("Search counts the folders it leaves out, or names those its scope points into", () => {
  assert.equal(noticeText(searchNotice(1, folders, "")), "Search covers scanned folders only. 1 folder not scanned.")
  assert.equal(noticeText(searchNotice(4, folders, "src/**")), "Search covers scanned folders only. 4 folders not scanned.")
  assert.deepEqual(searchNotice(4, folders, "apps/foo/**"), [{ text: "apps/foo", code: true }, { text: " is not scanned." }])
  assert.deepEqual(searchNotice(4, folders, "apps/**"),
    [{ text: "apps/foo", code: true }, { text: " and " }, { text: "apps/web", code: true }, { text: " are not scanned." }])
  assert.equal(noticeText(searchNotice(4, folders, "apps, docs, vendor")), "apps/foo, apps/web, and 2 more are not scanned.")
})
