import { loadTree, type TreeLoadResult } from "../api/page-data.ts"
import { firstPaintBudget, remainingWait, settleWithin } from "./first-load.ts"
import { readMemory, scanAllAsked } from "./workspace-memory.ts"

// The tree store holds one project's tree read at a time, so the route
// loader can start it beside the page and the workspace take it up when it
// mounts (decision 0193).

export interface TreeStoreDeps {
  load(project: string, all: boolean, signal: AbortSignal): Promise<TreeLoadResult>
  // all reports whether this browser asked to scan all of the project,
  // past its scan budget (decision 0206).
  all(project: string): boolean
}

export interface TreeStore {
  // start joins the project's read, pending or settled, or starts one; a
  // pending read of another project is aborted.
  start(project: string): Promise<TreeLoadResult>
  // reread starts a fresh read of the project, replacing any it holds.
  reread(project: string): Promise<TreeLoadResult>
  // settled is the project's read once it has settled, else null.
  settled(project: string): TreeLoadResult | null
  // waitedOut reports that a loader waited out its budget for the
  // project's current read.
  waitedOut(project: string): boolean
  markWaitedOut(project: string): void
  // mount records the project whose workspace is mounted, until the
  // returned function unmounts it; an unmounted project's settled read is
  // dropped, so its next workspace reads afresh.
  mount(project: string): () => void
  // mounted is the project whose workspace is mounted, or null.
  mounted(): string | null
}

interface Entry {
  project: string
  all: boolean
  controller: AbortController
  promise: Promise<TreeLoadResult>
  result: TreeLoadResult | null
  waitedOut: boolean
}

export function createTreeStore(deps: TreeStoreDeps): TreeStore {
  let entry: Entry | null = null
  let mountedProject: string | null = null

  const begin = (project: string, all: boolean): Entry => {
    if (entry && entry.result === null) entry.controller.abort()
    const controller = new AbortController()
    const promise = deps.load(project, all, controller.signal)
    const started: Entry = { project, all, controller, promise, result: null, waitedOut: false }
    promise.then((result) => {
      started.result = result
    }, () => {
      // A failed or aborted read keeps nothing: the next start reads again.
      if (entry === started) entry = null
    })
    entry = started
    return started
  }

  const current = (project: string): Entry | null => entry?.project === project ? entry : null

  return {
    start(project) {
      const all = deps.all(project)
      const held = current(project)
      if (held && held.all === all) return held.promise
      return begin(project, all).promise
    },
    reread(project) {
      return begin(project, deps.all(project)).promise
    },
    settled(project) {
      return current(project)?.result ?? null
    },
    waitedOut(project) {
      return current(project)?.waitedOut ?? false
    },
    markWaitedOut(project) {
      const held = current(project)
      if (held) held.waitedOut = true
    },
    mount(project) {
      mountedProject = project
      return () => {
        if (mountedProject === project) mountedProject = null
        const held = current(project)
        if (held && held.result !== null) entry = null
      }
    },
    mounted() {
      return mountedProject
    },
  }
}

// treeStore is the page's one store: reads lift the scan budget once this
// browser asked to scan all of the project.
export const treeStore: TreeStore = createTreeStore({
  load: (project, all, signal) => loadTree(project, signal, all),
  all: (project) => scanAllAsked(readMemory(), project),
})

export interface RouteTree {
  project: string
  // preload is the loader's: preloads never start a tree.
  preload: boolean
  signal: AbortSignal
}

// withRouteTree runs a route's page load with its project's tree. On a real
// navigation to a project whose workspace is not mounted (first load or a
// project switch) it starts the tree beside the page, then, once the page
// has loaded, waits for the tree up to firstPaintBudget from its start, so
// a quick tree mounts with the workspace. Navigations within the mounted
// project leave the tree to the workspace and never wait.
export async function withRouteTree<T>(store: TreeStore, route: RouteTree, page: () => Promise<T>,
  now: () => number = () => performance.now(), budget = firstPaintBudget): Promise<T> {
  const startedAt = now()
  const tree = !route.preload && route.project !== "" && store.mounted() !== route.project ? store.start(route.project) : null
  const result = await page()
  if (tree && !await settleWithin(tree, remainingWait(startedAt, now(), budget), route.signal) && !route.signal.aborted) {
    store.markWaitedOut(route.project)
  }
  return result
}
