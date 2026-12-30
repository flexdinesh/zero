import assert from "node:assert/strict"
import test from "node:test"

import type { TreeData, TreeNode } from "@zero/contracts"
import { awaitsRead, foldersToRestore, graftTree, readChain, unreadFolderPaths } from "./tree-graft.ts"

function file(path: string): TreeNode {
  return { fileType: "markdown", name: path.split("/").at(-1) ?? path, path, isDir: false, unread: false, open: false, selected: false, children: [] }
}

function folder(path: string, children: TreeNode[] = [], unread = false): TreeNode {
  return { fileType: "", name: path.split("/").at(-1) ?? path, path, isDir: true, unread, open: false, selected: false, children }
}

function data(tree: TreeNode[], counts: Partial<TreeData> = {}): TreeData {
  return {
    project: "/work", path: "", tree, fileCount: 1, empty: false,
    unreadFolders: [], unreadCount: 0, budget: 50_000, all: false, error: "", warnings: [], ...counts,
  }
}

const project = data([
  folder("apps", [folder("apps/web", [], true), file("apps/README.md")]),
  folder("build", [], true),
  folder("docs", [], true),
  file("README.md"),
], { fileCount: 2, unreadFolders: ["apps/web", "docs"], unreadCount: 2 })

// Decision 0206: an opened folder's entries take its place in the tree, and
// the project's counts are the read's.
test("a folder read grafts its entries under its unread folder and takes the project's counts", () => {
  const read = data([file("apps/web/index.ts"), folder("apps/web/src", [], true)],
    { path: "apps/web", fileCount: 3, unreadFolders: ["apps/web/src", "docs"], unreadCount: 2, budget: 50_000 })
  const grafted = graftTree(project, read)
  assert.deepEqual(grafted.tree[0], folder("apps", [
    folder("apps/web", [file("apps/web/index.ts"), folder("apps/web/src", [], true)]),
    file("apps/README.md"),
  ]))
  assert.equal(grafted.tree[1], project.tree[1])
  assert.equal(grafted.tree[3], project.tree[3])
  assert.equal(grafted.fileCount, 3)
  assert.deepEqual(grafted.unreadFolders, ["apps/web/src", "docs"])
  assert.equal(grafted.unreadCount, 2)
  assert.equal(grafted.path, "")
  assert.equal(project.tree[0]?.children[0]?.unread, true, "the tree it was given is unchanged")
})

test("a folder the tree lacks, or holds read, changes only the counts", () => {
  const counts = { fileCount: 9, empty: false, unreadFolders: [], unreadCount: 0, budget: 0, all: true }
  for (const path of ["missing", "apps/missing/deeper", "apps", "README.md"]) {
    const grafted = graftTree(project, data([file(`${path}/x.md`)], { path, ...counts }))
    assert.equal(grafted.tree, project.tree, path)
    assert.equal(grafted.fileCount, 9, path)
    assert.equal(grafted.unreadCount, 0, path)
    assert.equal(grafted.all, true, path)
    assert.equal(grafted.budget, 0, path)
  }
})

test("unread folders are listed, gitignored ones too", () => {
  assert.deepEqual([...unreadFolderPaths(project.tree)], ["apps/web", "build", "docs"])
})

// Remembered expanded folders the tree holds unread load on their own,
// parents before children, bounded.
test("remembered expanded folders the tree holds unread restore in tree order", () => {
  const remembered = ["docs/", "apps/", "apps/web/", "apps/web/src/", "README.md", "build"]
  assert.deepEqual(foldersToRestore(project.tree, remembered, new Set(), 32), ["apps/web", "build", "docs"])
  assert.deepEqual(foldersToRestore(project.tree, remembered, new Set(["build"]), 32), ["apps/web", "docs"])
  assert.deepEqual(foldersToRestore(project.tree, remembered, new Set(), 1), ["apps/web"])
  assert.deepEqual(foldersToRestore(project.tree, remembered, new Set(), 0), [])
  assert.deepEqual(foldersToRestore(project.tree, [], new Set(), 32), [])
})

test("a folder the tree lacks awaits a read only below an unread folder", () => {
  assert.equal(awaitsRead(project.tree, "apps/web/src/"), true)
  assert.equal(awaitsRead(project.tree, "docs/guides"), true)
  assert.equal(awaitsRead(project.tree, "apps/gone/"), false)
  assert.equal(awaitsRead(project.tree, "gone"), false)
  assert.equal(awaitsRead(project.tree, "apps/web/"), false)
  assert.equal(awaitsRead(project.tree, "apps"), false)
})

test("a file the tree lacks awaits a read only below an unread folder", () => {
  assert.equal(awaitsRead(project.tree, "docs/guide.md"), true)
  assert.equal(awaitsRead(project.tree, "apps/web/src/main.ts"), true)
  assert.equal(awaitsRead(project.tree, "apps/gone.md"), false)
  assert.equal(awaitsRead(project.tree, "gone.md"), false)
})

// A read folder whose only entry is a folder shows as one row with it;
// opening the folder opens the row's read folders too.
test("a read folder's chain of only-child read folders, ending at an unread one", () => {
  const chained = [
    folder("src", [folder("src/main", [folder("src/main/java", [file("src/main/java/App.java")])])]),
    folder("lib", [folder("lib/vendor", [], true)]),
    folder("pkg", [folder("pkg/a"), folder("pkg/b")]),
    folder("dist", [], true),
  ]
  assert.deepEqual(readChain(chained, "src"), ["src/main", "src/main/java"])
  assert.deepEqual(readChain(chained, "src/main"), ["src/main/java"])
  assert.deepEqual(readChain(chained, "lib"), [])
  assert.deepEqual(readChain(chained, "pkg"), [])
  assert.deepEqual(readChain(chained, "dist"), [])
  assert.deepEqual(readChain(chained, "missing"), [])
})
