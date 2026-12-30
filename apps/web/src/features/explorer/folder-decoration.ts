import type { FolderState } from "../../workspace/use-project-tree.ts"

export interface FolderDecoration {
  text: string
  title?: string
}

// folderDecoration is an Explorer folder row's trailing note (decision
// 0206): a folder the scan left unread says so until opened, then while it
// reads, and after a failed read until opened again. Read folders have none.
export function folderDecoration(unread: boolean, state: FolderState | undefined): FolderDecoration | null {
  if (state === "loading") return { text: "Scanning…" }
  if (!unread) return null
  if (state === "failed") return { text: "Couldn't scan", title: "Couldn't scan this folder. Open it again to retry." }
  return { text: "…", title: "Not scanned yet. Open to scan." }
}
