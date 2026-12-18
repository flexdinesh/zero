import { displayOrder, type CompareFile } from "./compare-files.ts"

// ChangesRow is one row of Uncommitted's tree: a folder holding changes,
// with chains of single folders on one row, or a file.
export type ChangesRow =
  // path ends with a slash; files are every change below it.
  | { kind: "folder"; path: string; name: string; depth: number; parent: string; open: boolean; files: readonly CompareFile[] }
  | { kind: "file"; path: string; name: string; depth: number; parent: string; file: CompareFile }

// changesTree lists the visible rows in review order; closed folders hide
// what is below them. folders are every folder row's path.
export function changesTree(files: readonly CompareFile[], closed: ReadonlySet<string>): { rows: ChangesRow[]; folders: string[] } {
  const rows: ChangesRow[] = []
  const folders: string[] = []
  const walk = (entries: readonly CompareFile[], prefix: string, parent: string, depth: number, visible: boolean) => {
    for (let index = 0; index < entries.length;) {
      const file = entries[index]
      if (!file) break
      const rest = file.path.slice(prefix.length)
      const slash = rest.indexOf("/")
      if (slash < 0) {
        if (visible) rows.push({ kind: "file", path: file.path, name: rest, depth, parent, file })
        index++
        continue
      }
      const top = prefix + rest.slice(0, slash + 1)
      let end = index + 1
      while (entries[end]?.path.startsWith(top)) end++
      const below = entries.slice(index, end)
      const path = sharedFolder(below, top)
      const open = !closed.has(path)
      folders.push(path)
      if (visible) rows.push({ kind: "folder", path, name: path.slice(prefix.length, -1), depth, parent, open, files: below })
      walk(below, path, path, depth + 1, visible && open)
      index = end
    }
  }
  walk(displayOrder(files), "", "", 0, true)
  return { rows, folders }
}

// sharedFolder is the deepest folder holding every file.
function sharedFolder(files: readonly CompareFile[], folder: string): string {
  const first = files[0]?.path ?? ""
  for (;;) {
    const slash = first.indexOf("/", folder.length)
    if (slash < 0) return folder
    const deeper = first.slice(0, slash + 1)
    if (!files.every((file) => file.path.startsWith(deeper))) return folder
    folder = deeper
  }
}
