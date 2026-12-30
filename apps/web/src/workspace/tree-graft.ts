import type { TreeData, TreeNode } from "@zero/contracts"

// A project's scan stops at its entry budget and lists the folders it left
// unread; a folder loads when opened (decision 0206). These pure functions
// put a folder read into the tree and pick the folders to read.

// graftTree puts a folder read (GET /api/tree?path=) into the project's
// tree: its entries become the children of the matching unread folder, which
// is unread no more, and the project-wide counts are the read's. A folder
// the tree lacks, or already holds read, leaves the tree's nodes as they are.
export function graftTree(tree: TreeData, folder: TreeData): TreeData {
  const counts = {
    fileCount: folder.fileCount,
    empty: folder.empty,
    unreadFolders: folder.unreadFolders,
    unreadCount: folder.unreadCount,
    budget: folder.budget,
    all: folder.all,
  }
  const nodes = graftNodes(tree.tree, folder.path, folder.tree)
  return { ...tree, ...counts, tree: nodes ?? tree.tree }
}

// graftNodes returns nodes with path's children set, or null when no
// unread folder at path was found.
function graftNodes(nodes: readonly TreeNode[], path: string, children: TreeNode[]): TreeNode[] | null {
  for (const [index, node] of nodes.entries()) {
    if (!node.isDir) continue
    let replaced: TreeNode | null = null
    if (node.path === path) {
      if (!node.unread) return null
      replaced = { ...node, unread: false, children }
    } else if (path.startsWith(`${node.path}/`)) {
      const grafted = graftNodes(node.children, path, children)
      if (!grafted) return null
      replaced = { ...node, children: grafted }
    }
    if (replaced) return nodes.map((entry, at) => at === index ? replaced : entry)
  }
  return null
}

// folderPath is a tree row's project-relative folder path: the tree's
// trailing "/" dropped.
export function folderPath(path: string): string {
  return path.endsWith("/") ? path.slice(0, -1) : path
}

// unreadFolderPaths are the tree's unread folders, gitignored ones too.
export function unreadFolderPaths(nodes: readonly TreeNode[]): Set<string> {
  const unread = new Set<string>()
  const walk = (entries: readonly TreeNode[]) => {
    for (const node of entries) {
      if (!node.isDir) continue
      if (node.unread) unread.add(node.path)
      else walk(node.children)
    }
  }
  walk(nodes)
  return unread
}

// foldersToRestore are the remembered expanded folders (tree paths, with or
// without the trailing "/") the tree holds unread, in tree order, which puts
// parents before children; skip leaves out folders already asked for, and
// at most limit are returned.
export function foldersToRestore(tree: readonly TreeNode[], remembered: readonly string[], skip: ReadonlySet<string>, limit: number): string[] {
  if (limit <= 0 || remembered.length === 0) return []
  const wanted = new Set(remembered.map(folderPath))
  const found: string[] = []
  const walk = (entries: readonly TreeNode[]) => {
    for (const node of entries) {
      if (found.length >= limit) return
      if (!node.isDir) continue
      if (node.unread) {
        if (wanted.has(node.path) && !skip.has(node.path)) found.push(node.path)
      } else {
        walk(node.children)
      }
    }
  }
  walk(tree)
  return found
}

// awaitsRead reports that path, a file or folder the tree does not hold,
// may still appear: its nearest folder the tree holds is unread. A path
// under a read folder is gone.
export function awaitsRead(tree: readonly TreeNode[], path: string): boolean {
  const target = folderPath(path)
  let nodes = tree
  for (;;) {
    const node = nodes.find((entry) => entry.isDir && (target === entry.path || target.startsWith(`${entry.path}/`)))
    // The nearest folder held is read (the root always is), or path is held.
    if (!node || node.path === target) return false
    if (node.unread) return true
    nodes = node.children
  }
}

// readChain are the folders a read folder shows as one row with it: each
// the only entry of the one before, read (Pierre flattens such a chain, and
// the row opens as its last folder does). An unread folder ends the chain:
// it reads when opened.
export function readChain(tree: readonly TreeNode[], path: string): string[] {
  let nodes = tree
  let node: TreeNode | undefined
  for (;;) {
    node = nodes.find((entry) => entry.isDir && (path === entry.path || path.startsWith(`${entry.path}/`)))
    if (!node || node.path === path) break
    nodes = node.children
  }
  const chain: string[] = []
  while (node && !node.unread) {
    const [only, ...rest] = node.children
    if (!only || rest.length > 0 || !only.isDir || only.unread) break
    chain.push(only.path)
    node = only
  }
  return chain
}
