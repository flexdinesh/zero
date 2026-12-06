import type { TreeData } from "@zero/contracts"
import { useCallback, useEffect, useRef, useState } from "react"

import { isAbort } from "../api/http.ts"
import { loadFolder, type TreeLoadResult } from "../api/page-data.ts"
import { treeStore, type TreeStore } from "./tree-store.ts"
import { foldersToRestore, graftTree } from "./tree-graft.ts"
import { projectMemory, readMemory, rememberScanAll, updateMemory } from "./workspace-memory.ts"

// FolderState is an unread folder's read: loading, or failed until opened
// again (decision 0206). A read folder has none.
export type FolderState = "loading" | "failed"

export interface ProjectTree {
  // tree is the project's latest tree, or null until the first arrives.
  tree: TreeData | null
  // failure explains why the tree could not be read; a kept tree stays.
  failure: string
  // waited reports that the route waited out its first-paint budget for
  // this tree: its skeleton shows at once, continuing the frame's.
  waited: boolean
  // folders are the unread folders being read or whose read failed.
  folders: ReadonlyMap<string, FolderState>
  // refresh rereads the tree, keeping the current one meanwhile.
  refresh(): void
  // openFolder reads an unread folder into the tree; a failed one retries.
  openFolder(path: string): void
  // scanAll lifts the project's scan budget, remembered in this browser,
  // and rereads the tree, keeping the current one meanwhile.
  scanAll(): void
}

interface ProjectTreeOptions {
  store?: TreeStore
  load?: (project: string, path: string, signal: AbortSignal) => Promise<TreeLoadResult>
  // onGrow hears that the tree took in files the scan had left unread: an
  // opened folder or Scan all.
  onGrow?: () => void
}

interface TreeState {
  tree: TreeData | null
  failure: string
}

// Remembered expanded folders the tree holds unread load on their own, at
// most restoreLimit per tree and restoreParallel at a time.
const restoreLimit = 32
const restoreParallel = 4

const noFolders: ReadonlyMap<string, FolderState> = new Map()

function stateOf(result: TreeLoadResult | null): TreeState {
  if (result === null) return { tree: null, failure: "" }
  return result.kind === "tree" ? { tree: result.tree, failure: "" } : { tree: null, failure: result.message }
}

// useProjectTree reads a project's file tree apart from its documents, so the
// workspace shows before a large folder's scan (decision 0192). The route
// loader starts the read beside the page; a tree it already has mounts with
// the workspace (decision 0193). Folders the scan left unread load when
// opened (decision 0206). Mount it once per project.
export function useProjectTree(project: string, { store = treeStore, load = loadFolder, onGrow }: ProjectTreeOptions = {}): ProjectTree {
  const [state, setState] = useState<TreeState>(() => stateOf(store.settled(project)))
  const [waited] = useState(() => store.waitedOut(project))
  const [folders, setFolders] = useState<ReadonlyMap<string, FolderState>>(noFolders)
  const live = useRef(true)
  // The latest state, kept beside React's so folder reads graft onto it.
  const current = useRef(state)
  const folderStates = useRef(folders)
  const reads = useRef(new AbortController())
  // restoring is this tree's restore of remembered expanded folders: those
  // remembered when the tree arrived, and those already asked for.
  const restoring = useRef<{ remembered: readonly string[]; asked: Set<string> }>({ remembered: [], asked: new Set() })
  const grow = useRef(onGrow)
  useEffect(() => { grow.current = onGrow }, [onGrow])

  const commit = useCallback((next: TreeState) => {
    current.current = next
    setState(next)
  }, [])
  const setFolder = useCallback((path: string, folder: FolderState | null) => {
    const next = new Map(folderStates.current)
    if (folder) next.set(path, folder)
    else next.delete(path)
    folderStates.current = next
    setFolders(next)
  }, [])

  const openFolderRef = useRef<(path: string) => void>(() => {})
  // restore asks for the remembered expanded folders the tree holds unread,
  // within the limits; it runs when a tree arrives and as each read ends.
  const restore = useCallback(() => {
    const tree = current.current.tree
    if (!tree || tree.error) return
    const { remembered, asked } = restoring.current
    let loading = 0
    for (const folder of folderStates.current.values()) if (folder === "loading") loading++
    const skip = new Set([...asked, ...folderStates.current.keys()])
    const next = foldersToRestore(tree.tree, remembered, skip, Math.min(restoreParallel - loading, restoreLimit - asked.size))
    for (const path of next) {
      asked.add(path)
      openFolderRef.current(path)
    }
  }, [])

  const openFolder = useCallback((path: string) => {
    if (!project || folderStates.current.get(path) === "loading") return
    setFolder(path, "loading")
    const signal = reads.current.signal
    const settle = (folder: TreeData | null) => {
      if (!live.current || signal.aborted) return
      const tree = current.current.tree
      if (!folder || folder.error || !tree) {
        setFolder(path, "failed")
      } else {
        commit({ tree: graftTree(tree, folder), failure: current.current.failure })
        setFolder(path, null)
        grow.current?.()
      }
      restore()
    }
    load(project, path, signal).then((result) => settle(result.kind === "tree" ? result.tree : null), (error: unknown) => {
      if (!isAbort(error)) settle(null)
    })
  }, [commit, load, project, restore, setFolder])
  useEffect(() => { openFolderRef.current = openFolder }, [openFolder])

  const take = useCallback((read: Promise<TreeLoadResult>, grew = false) => {
    read.then((result) => {
      if (!live.current) return
      const held = current.current
      // A failed reread keeps the tree it had; the tree it has is kept as is.
      if (result.kind === "tree") {
        if (held.tree !== result.tree || held.failure) commit({ tree: result.tree, failure: "" })
        // Each tree restores the remembered expanded folders it holds unread.
        restoring.current = { remembered: projectMemory(readMemory(), project)?.expanded ?? [], asked: new Set() }
        restore()
        if (grew) grow.current?.()
      } else {
        commit({ tree: held.tree, failure: result.message })
      }
    }, (error: unknown) => {
      if (live.current && !isAbort(error)) commit({ tree: current.current.tree, failure: "Could not load files." })
    })
  }, [commit, project, restore])

  useEffect(() => {
    live.current = true
    if (!project) return
    const controller = new AbortController()
    reads.current = controller
    const unmount = store.mount(project)
    // Join the loader's read, settled or pending, or read now when the
    // route started none.
    take(store.start(project))
    return () => {
      live.current = false
      controller.abort()
      unmount()
    }
  }, [project, store, take])

  const refresh = useCallback(() => {
    if (project) take(store.reread(project))
  }, [project, store, take])
  const scanAll = useCallback(() => {
    if (!project) return
    updateMemory((memory) => rememberScanAll(memory, project))
    take(store.reread(project), true)
  }, [project, store, take])
  return { tree: state.tree, failure: state.failure, waited, folders, refresh, openFolder, scanAll }
}
