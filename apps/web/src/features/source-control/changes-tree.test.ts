import assert from "node:assert/strict"
import test from "node:test"

import type { CompareFile } from "./compare-files.ts"
import { changesTree } from "./changes-tree.ts"

const files = ["README.md", "src/lib/deep/a.ts", "src/lib/deep/b.ts", "src/lib-old/c.ts", "docs/one/two/three.md"]
  .map((path): CompareFile => ({ path, status: "modified" }))

test("folders come first, single chains share a row, and siblings sharing a prefix stay apart", () => {
  const { rows, folders } = changesTree(files, new Set())
  assert.deepEqual(rows.map((row) => `${"  ".repeat(row.depth)}${row.name}`), [
    "docs/one/two", "  three.md", "src", "  lib/deep", "    a.ts", "    b.ts", "  lib-old", "    c.ts", "README.md",
  ])
  assert.deepEqual(folders, ["docs/one/two/", "src/", "src/lib/deep/", "src/lib-old/"])
  assert.equal(rows.find((row) => row.name === "a.ts")?.parent, "src/lib/deep/")
})

test("a closed folder hides its rows but keeps every file below it", () => {
  const { rows, folders } = changesTree(files, new Set(["src/"]))
  assert.deepEqual(rows.map((row) => row.name), ["docs/one/two", "three.md", "src", "README.md"])
  const src = rows.find((row) => row.path === "src/")
  assert.ok(src?.kind === "folder")
  assert.equal(src.open, false)
  assert.deepEqual(src.files.map((file) => file.path), ["src/lib/deep/a.ts", "src/lib/deep/b.ts", "src/lib-old/c.ts"])
  assert.equal(folders.length, 4)
})
