import type { FileTree as FileTreeModel, GitStatusEntry } from "@pierre/trees"
import { FileTree as PierreFileTree, useFileTree } from "@pierre/trees/react"
import { ChevronDownIcon, ChevronsDownUpIcon, ChevronsUpDownIcon, FunnelIcon, GitBranchIcon, GitForkIcon, SearchIcon, XIcon } from "lucide-react"
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"

import { FilenameFilter, useFilenameFilter, type FilenameFilterState } from "./FilenameFilter.tsx"
import { countFiles, filterTreeByFilename } from "./filename-filter.ts"

import type { PageData, TreeData, TreeNode } from "@zero/contracts"

import { projectShortcutLabel } from "../../workspace/shortcut-labels.ts"
import { Button } from "../../components/ui/button.tsx"
import { SkeletonRows } from "../../components/ui/skeleton-rows.tsx"
import { treeCSS } from "../../lib/tree-css.ts"
import { treeIcons } from "../../lib/tree-icons.ts"
import { writeClipboard } from "../../lib/clipboard.ts"
import { desktopBridge } from "../../lib/desktop-bridge.ts"
import { absolutePath, isTreeMenuAction, treeMenuItems, treeRowPath, type TreeMenuAction } from "./tree-menu.ts"
import { TreeRowMenu } from "./TreeRowMenu.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { treeRowHeight } from "../../components/ui/tree-rows.ts"
import { useSettings } from "../../settings/SettingsProvider.tsx"
import { uiScale } from "../../settings/settings.ts"
import { SidebarBody } from "../../workspace/SidebarBody.tsx"
import { awaitsRead, folderPath, readChain, unreadFolderPaths } from "../../workspace/tree-graft.ts"
import type { FolderState } from "../../workspace/use-project-tree.ts"
import { UnscannedNotice } from "../../workspace/UnscannedNotice.tsx"
import type { NoticePart } from "../../workspace/unscanned-model.ts"
import { projectMemory, readMemory, rememberExpanded, updateMemory } from "../../workspace/workspace-memory.ts"
import { folderDecoration } from "./folder-decoration.ts"

const mac = typeof navigator !== "undefined" && navigator.platform.includes("Mac")

function treePaths(nodes: readonly TreeNode[]): string[] {
  return nodes.flatMap((node) => node.isDir
    ? [`${node.path}/`, ...treePaths(node.children)]
    : [node.path])
}

// ancestorDirectories are the tree paths of the folders holding path.
function ancestorDirectories(path: string): string[] {
  const segments = path.split("/")
  return segments.slice(1).map((_, index) => `${segments.slice(0, index + 1).join("/")}/`)
}

const noNodes: readonly TreeNode[] = []
const noWarnings: readonly string[] = []
const noFolders: ReadonlyMap<string, FolderState> = new Map()
// The filename filter sees only what the scan read (decision 0206).
const filterNotice: readonly NoticePart[] = [{ text: "Filter covers scanned folders only." }]

interface FileTreeProps {
  // gitStatus decorates changed files; entries outside the tree are ignored.
  gitStatus: readonly GitStatusEntry[]
  // tree is the project's tree, or null while it loads (decision 0192).
  tree: TreeData | null
  // treeFailure explains a tree that could not be read.
  treeFailure: string
  // treeWaited shows the loading rows at once: the route waited out its
  // budget for the tree, so the frame's rows are on screen (decision 0193).
  treeWaited: boolean
  // folders are the unread folders being read or whose read failed.
  folders?: ReadonlyMap<string, FolderState>
  // onOpenFolder reads a folder the scan left unread (decision 0206).
  onOpenFolder(path: string): void
  // onScanAll scans the rest of the project.
  onScanAll(): void
  mobile: boolean
  visible: boolean
  onNavigate(path: string): void
  onOpenProjects(): void
  // onOpenWorktrees lists the current repository's worktrees.
  onOpenWorktrees(): void
  page: PageData
  // open reveals the Explorer.
  registerOpen(open: (() => void) | null): void
  // onFindFile opens Quick Open (decision 0145).
  onFindFile(): void
  // onReveal shows the Explorer view, opening the mobile drawer.
  onReveal(): void
  // onDismiss closes the mobile drawer after a file opens.
  onDismiss(): void
  // onShowHistory filters Source Control's commits to a file (decision 0114).
  onShowHistory(path: string): void
}

interface ExplorerState {
  model: FileTreeModel | null
  expanded: string[] | null
}

export function FileTree({ onReveal, registerOpen, mobile, ...props }: FileTreeProps) {
  const filter = useFilenameFilter()
  const nodes = useRef(props.tree?.tree ?? noNodes)
  const state = useRef<ExplorerState>({ model: null, expanded: null })
  const scale = uiScale(useSettings().settings)
  const [rows, setRows] = useState(() => ({ mobile, scale }))
  useLayoutEffect(() => { nodes.current = props.tree?.tree ?? noNodes }, [props.tree])
  useEffect(() => {
    registerOpen(onReveal)
    return () => registerOpen(null)
  }, [onReveal, registerOpen])

  // saveState keeps expansion across an Explorer remount.
  const saveState = useCallback(() => {
    const model = state.current.model
    if (!model) return
    const expanded = new Set(state.current.expanded)
    for (const path of treePaths(nodes.current)) {
      const item = model.getItem(path)
      if (item && "isExpanded" in item) {
        if (item.isExpanded()) expanded.add(path)
        else expanded.delete(path)
      }
    }
    state.current.expanded = [...expanded]
  }, [])
  // Pierre fixes row height at creation. Snapshot expansion before remounting.
  useEffect(() => {
    if (mobile === rows.mobile && scale === rows.scale) return
    saveState()
    setRows({ mobile, scale })
  }, [mobile, rows, saveState, scale])

  const itemHeight = treeRowHeight(rows.mobile, rows.scale)
  return <SidebarBody visible={props.visible}>
    <Explorer {...props} key={`${rows.mobile ? "mobile" : "desktop"}-${itemHeight}-${props.tree ? "tree" : "loading"}`} mobile={rows.mobile}
      itemHeight={itemHeight} filter={filter} state={state} />
  </SidebarBody>
}

function Explorer({ gitStatus, tree, treeFailure, treeWaited, folders = noFolders, onOpenFolder, onScanAll, onFindFile, onNavigate, onOpenProjects, onOpenWorktrees, onDismiss, onShowHistory, page, mobile, visible, itemHeight, state, filter }: Omit<FileTreeProps, "onReveal" | "registerOpen"> & {
  itemHeight: number
  filter: FilenameFilterState
  state: RefObject<ExplorerState>
}) {
  const hasData = tree !== null
  const treeNodes = tree?.tree ?? noNodes
  // Folders the scan left unread load when opened (decision 0206); their
  // tree paths end in "/".
  const unreadDirectories = useMemo(() => new Set([...unreadFolderPaths(treeNodes)].map((path) => `${path}/`)), [treeNodes])
  const warnings = tree?.warnings ?? noWarnings
  const visibleTree = useMemo(() => filterTreeByFilename(treeNodes, filter.matcher), [treeNodes, filter.matcher])
  const totalCount = useMemo(() => countFiles(treeNodes), [treeNodes])
  const visibleCount = useMemo(() => countFiles(visibleTree), [visibleTree])
  const paths = useMemo(() => treePaths(visibleTree), [visibleTree])
  const directoryPaths = useMemo(() => treePaths(treeNodes).filter((path) => path.endsWith("/")), [treeNodes])
  const directories = useMemo(() => new Set(directoryPaths), [directoryPaths])
  // The tree marks no selection (decision 0192): the selected file's folders
  // open first.
  const [remembered] = useState(() => state.current.expanded ?? projectMemory(readMemory(), page.project)?.expanded)
  const [initialExpanded] = useState(() => remembered?.filter((path, index, all) => directories.has(path) && all.indexOf(path) === index)
    ?? ancestorDirectories(page.at ? "" : page.selected).filter((path) => directories.has(path)))
  const expandedPaths = useRef(new Set(initialExpanded))
  // pendingExpanded are remembered expanded folders inside folders not read
  // yet: they stay remembered, and expand once their folder reads.
  const pendingExpanded = useRef(new Set(remembered?.filter((path) => !directories.has(path) && awaitsRead(treeNodes, path))))
  const rememberedExpanded = useRef<readonly string[] | null>(null)
  const [hasExpanded, setHasExpanded] = useState(expandedPaths.current.size > 0)
  const previousPaths = useRef(paths)
  const previousUnread = useRef(unreadDirectories)
  // A snapshot (page.at) selects no working-tree file.
  const selectedFile = page.at ? "" : page.selected
  const previousSelected = useRef(selectedFile)
  // A selected file inside folders the scan left unread reads them, nearest
  // first, then shows (decision 0206): revealing is that file, and
  // revealAsked the file and folder last asked for, so a failed read is not
  // asked again.
  const revealing = useRef("")
  const revealAsked = useRef("")
  const filterShelfId = useId()
  const filterInput = useRef<HTMLInputElement>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  const syncing = useRef(false)
  const current = useRef({ onNavigate, onDismiss, onShowHistory, onOpenFolder, page })
  // Pierre fixes its row decoration renderer at creation: it reads these.
  const decorations = useRef({ unread: unreadDirectories, folders })
  // runMenuAction runs a row menu's action on a project-relative path.
  const runMenuAction = useCallback((action: TreeMenuAction, path: string, reveal?: (project: string, path: string) => void) => {
    const { page: shown, onShowHistory: showHistory } = current.current
    const project = shown.project
    if (!project) return
    if (action === "file-history") showHistory(path)
    else if (action === "reveal") reveal?.(project, path)
    else writeClipboard(action === "copy-path" ? absolutePath(project, path) : path).catch(() => undefined)
  }, [])
  // The desktop app gives rows a native menu with Reveal (decision 0081);
  // browsers render the same items on the themed menu (decision 0114).
  const [rowMenu] = useState(() => {
    const bridge = desktopBridge()
    const show = bridge?.showContextMenu ?? null
    const reveal = bridge?.revealPath ?? null
    return show && reveal ? { show, reveal } : null
  })
  const { model } = useFileTree({
    ...(rowMenu ? {
      composition: {
        // Right-click and the context-menu keys open it (Pierre's default).
        contextMenu: {
          onOpen(item: { kind: "directory" | "file"; path: string }, context: { anchorRect: { x: number; y: number }; close(options?: { restoreFocus?: boolean }): void }) {
            const path = treeRowPath(item.path)
            void rowMenu.show(treeMenuItems({ file: item.kind === "file", reveal: true }), context.anchorRect.x, context.anchorRect.y).then((id) => {
              context.close({ restoreFocus: id !== "file-history" })
              if (isTreeMenuAction(id)) runMenuAction(id, path, rowMenu.reveal)
            })
          },
        },
      },
    } : {}),
    paths,
    initialExpandedPaths: initialExpanded,
    itemHeight,
    initialSelectedPaths: paths.includes(selectedFile) ? [selectedFile] : [],
    density: "compact",
    search: false,
    unsafeCSS: treeCSS,
    icons: treeIcons,
    renderRowDecoration({ item }) {
      if (item.kind !== "directory") return null
      const path = treeRowPath(item.path)
      const { unread, folders: states } = decorations.current
      return folderDecoration(unread.has(`${path}/`), states.get(path))
    },
    onSelectionChange(selected) {
      if (syncing.current) return
      const focused = model.getFocusedPath()
      const path = focused && selected.includes(focused) ? focused : selected.at(-1)
      if (!path || model.getItem(path)?.isDirectory()) return
      current.current.onDismiss()
      if (path !== current.current.page.selected || current.current.page.at) current.current.onNavigate(path)
    },
  })
  const syncExpandedPaths = useCallback(() => {
    // A loading tree has no folders: it must not clear the kept expansion.
    if (!hasData) return
    // A folder just opened that the scan left unread reads now.
    const opened: string[] = []
    for (const path of directoryPaths) {
      const item = model.getItem(path)
      if (item && "isExpanded" in item) {
        if (item.isExpanded()) {
          if (!expandedPaths.current.has(path) && unreadDirectories.has(path)) opened.push(folderPath(path))
          expandedPaths.current.add(path)
        } else {
          expandedPaths.current.delete(path)
        }
      }
    }
    for (const path of opened) current.current.onOpenFolder(path)
    const expanded = [...[...expandedPaths.current].filter((path) => directories.has(path)), ...pendingExpanded.current]
    const previous = rememberedExpanded.current
    state.current.expanded = expanded
    if (hasData && !tree.error && page.project && (previous === null
      || expanded.length !== previous.length || expanded.some((path, index) => path !== previous[index]))) {
      updateMemory((memory) => rememberExpanded(memory, page.project, expanded))
      rememberedExpanded.current = expanded
    }
    setHasExpanded(directoryPaths.some((path) => expandedPaths.current.has(path)))
  }, [directories, directoryPaths, hasData, model, page.project, state, tree?.error, unreadDirectories])

  useLayoutEffect(() => { current.current = { onNavigate, onDismiss, onShowHistory, onOpenFolder, page } }, [onDismiss, onNavigate, onOpenFolder, onShowHistory, page])

  useLayoutEffect(() => { state.current.model = model }, [model, state])

  // Only paths the tree shows carry a decoration; Source Control lists the rest.
  const shownPaths = useMemo(() => new Set(paths), [paths])
  const shownStatus = useMemo(() => gitStatus.filter((entry) => shownPaths.has(entry.path)), [gitStatus, shownPaths])
  useLayoutEffect(() => {
    if (visible) model.setGitStatus(shownStatus)
  }, [model, shownStatus, visible])
  // Folder notes follow unread folders and their reads: redraw the rows.
  // Pierre skips an unchanged status, so clear it first.
  const drawn = useRef<typeof decorations.current | null>(null)
  useLayoutEffect(() => {
    if (decorations.current.unread !== unreadDirectories || decorations.current.folders !== folders) {
      decorations.current = { unread: unreadDirectories, folders }
    }
    if (!visible || drawn.current === decorations.current) return
    drawn.current = decorations.current
    model.setGitStatus(undefined)
    model.setGitStatus(shownStatus)
  }, [folders, model, shownStatus, unreadDirectories, visible])

  useLayoutEffect(() => {
    if (!visible) return
    syncing.current = true
    const changed = paths.length !== previousPaths.current.length
      || paths.some((path, index) => path !== previousPaths.current[index])
    if (changed) {
      for (const path of previousPaths.current) {
        const item = model.getItem(path)
        if (item && "isExpanded" in item) {
          if (item.isExpanded()) expandedPaths.current.add(path)
          else expandedPaths.current.delete(path)
        }
      }
      // Remembered folders inside a folder just read expand with it; those
      // that can no longer appear are forgotten.
      for (const path of pendingExpanded.current) {
        if (directories.has(path)) expandedPaths.current.add(path)
        if (directories.has(path) || !awaitsRead(treeNodes, path)) pendingExpanded.current.delete(path)
      }
      // An open folder just read opens the read folders Pierre shows in its
      // row, so its entries show.
      for (const path of previousUnread.current) {
        if (unreadDirectories.has(path) || !expandedPaths.current.has(path)) continue
        for (const chained of readChain(treeNodes, folderPath(path))) expandedPaths.current.add(`${chained}/`)
      }
      previousUnread.current = unreadDirectories
      state.current.expanded = [...expandedPaths.current]
      model.resetPaths(paths, { initialExpandedPaths: state.current.expanded })
      previousPaths.current = paths
    }
    for (const path of model.getSelectedPaths()) {
      if (path !== selectedFile) model.getItem(path)?.deselect()
    }
    if (selectedFile && !model.getItem(selectedFile) && awaitsRead(treeNodes, selectedFile)) {
      const unread = ancestorDirectories(selectedFile).find((path) => unreadDirectories.has(path))
      const ask = `${selectedFile}\n${unread ?? ""}`
      if (unread && revealAsked.current !== ask) {
        revealAsked.current = ask
        revealing.current = selectedFile
        current.current.onOpenFolder(folderPath(unread))
      }
    }
    if (selectedFile && model.getItem(selectedFile)) {
      if (selectedFile !== previousSelected.current || revealing.current === selectedFile) {
        revealing.current = ""
        const segments = selectedFile.split("/")
        for (let index = 1; index < segments.length; index++) {
          const item = model.getItem(segments.slice(0, index).join("/"))
          if (item && "expand" in item) item.expand()
        }
        model.scrollToPath(selectedFile, { focus: false })
      }
      model.getItem(selectedFile)?.select()
    }
    previousSelected.current = selectedFile
    syncing.current = false
    syncExpandedPaths()
  }, [directories, model, selectedFile, paths, state, syncExpandedPaths, treeNodes, unreadDirectories, visible])

  useLayoutEffect(() => model.subscribe(() => {
    if (syncing.current) return
    syncExpandedPaths()
  }), [model, syncExpandedPaths])

  const toggleDirectories = () => {
    const expand = !hasExpanded
    syncing.current = true
    for (const path of directoryPaths) {
      // Expand all leaves folders the scan left unread closed.
      if (expand && unreadDirectories.has(path)) continue
      if (expand) expandedPaths.current.add(path)
      else expandedPaths.current.delete(path)
      const item = model.getItem(path)
      if (item && "expand" in item) {
        if (expand) item.expand()
        else item.collapse()
      }
    }
    syncing.current = false
    syncExpandedPaths()
  }

  const focusFirstRow = () => {
    const first = model.getVisibleRows(0, 0)[0]
    if (!first) return
    model.scrollToPath(first.path)
    requestAnimationFrame(() => {
      const row = model.getFileTreeContainer()?.shadowRoot
        ?.querySelector(`[role="treeitem"][data-item-path="${CSS.escape(first.path)}"]`)
      if (row instanceof HTMLElement) row.focus()
    })
  }

  // The filename filter row shows on demand; hiding it keeps the filter
  // applied, and the funnel's dot says so (decision 0145).
  const filterActive = filter.matcher !== null
  const toggleFilter = () => {
    const shown = !filter.shown
    filter.setShown(shown)
    if (shown) requestAnimationFrame(() => filterInput.current?.focus())
  }
  const hideFilter = () => {
    filter.setShown(false)
    filterButton.current?.focus()
  }

  // A linked worktree shows a colored fork; other checkouts show a branch.
  const projectName = page.repository || page.rootName || page.project
  const branchIcon = page.projectKind === "worktree"
    ? <GitForkIcon className="worktree-icon" aria-hidden="true" />
    : <GitBranchIcon aria-hidden="true" />

  return (
    <aside className="file-explorer" aria-label="Files">
      <div className="explorer-header">
        <Button variant="ghost" size="sm" className="project-trigger" aria-haspopup="dialog"
          aria-label={`Switch project (${projectName || "none"})`}
          aria-keyshortcuts="Control+O Meta+O" title={`Switch project (${projectShortcutLabel})`} onClick={onOpenProjects}>
          <span>{projectName || "Files"}</span>
          <ChevronDownIcon aria-hidden="true" />
        </Button>
        {page.branch && (page.worktrees > 1
          ? (
            <Button variant="ghost" size="sm" className="project-branch" aria-haspopup="dialog"
              aria-label={`Switch worktree (${page.branch})`} title={`Switch worktree (${page.branch})`} onClick={onOpenWorktrees}>
              {branchIcon}
              <span>{page.branch}</span>
            </Button>
          )
          : (
            <span className="project-branch" title={`${page.projectKind === "worktree" ? "Worktree" : "Branch"} ${page.branch}`}>
              {branchIcon}
              <span>{page.branch}</span>
            </span>
          ))}
        <IconButton label="Search files" aria-haspopup="dialog" aria-keyshortcuts="Control+P Meta+P"
          title={`Search files (${mac ? "⌘P" : "Ctrl+P"})`}
          icon={<SearchIcon aria-hidden="true" />} onClick={onFindFile} />
        <IconButton ref={filterButton} label="Filter files by name" aria-pressed={filter.shown} aria-controls={filterShelfId}
          indicator={filterActive && !filter.shown}
          title={filterActive && !filter.shown ? `Filter files by name (filtering: ${filter.applied})` : "Filter files by name"}
          disabled={!hasData || page.projectUnavailable}
          icon={<FunnelIcon aria-hidden="true" />} onClick={toggleFilter} />
        <IconButton label={hasExpanded ? "Collapse all folders" : "Expand all folders"}
          disabled={!hasData || directoryPaths.length === 0}
          icon={hasExpanded ? <ChevronsDownUpIcon aria-hidden="true" /> : <ChevronsUpDownIcon aria-hidden="true" />}
          onClick={toggleDirectories} />
        {mobile && <IconButton label="Close files" icon={<XIcon aria-hidden="true" />} onClick={onDismiss} />}
      </div>
      <div className="explorer-shelf" id={filterShelfId} hidden={!filter.shown || !hasData || page.projectUnavailable}>
        <FilenameFilter filter={filter} inputRef={filterInput}
          totalCount={totalCount} visibleCount={visibleCount} onFocusTree={focusFirstRow} onHide={hideFilter} />
        {filterActive && (tree?.unreadCount ?? 0) > 0 && (
          <UnscannedNotice className="explorer-unscanned" parts={filterNotice} onScanAll={onScanAll} />
        )}
      </div>
      {page.projectUnavailable ? <p className="muted">{page.project ? "Project unavailable." : "No folder is open."}</p>
        : !hasData ? treeFailure ? <p className="muted">Files unavailable.</p> : <SkeletonRows label="Loading files" delayed={!treeWaited} />
        : tree.error ? <p className="muted">{tree.errorCode === "privacyBlocked" || tree.errorCode === "folderUnreadable" ? "Can't read this folder." : "Files unavailable."}</p>
        : tree.empty && treeNodes.length === 0 ? <p className="muted">No files found.</p>
        : paths.length === 0 ? <p className="muted explorer-empty">
          No files match <code>{filter.applied}</code>
          <Button variant="outline" className="explorer-empty-action" onClick={filter.clear}>Clear filter</Button>
        </p>
        : <>
          <PierreFileTree model={model} className="file-tree-host" aria-label="Files"
            renderContextMenu={rowMenu ? undefined : (item, context) => (
              <TreeRowMenu anchor={context.anchorElement} name={item.name}
                items={treeMenuItems({ file: item.kind === "file", reveal: false })}
                onAction={(action) => runMenuAction(action, treeRowPath(item.path))}
                onClose={(restoreFocus) => context.close({ restoreFocus })} />
            )}
            onClick={() => {
            const focused = model.getFocusedPath()
            if (focused && !model.getItem(focused)?.isDirectory() && model.getSelectedPaths().includes(focused)) onDismiss()
          }} />
        </>}
      {warnings.length > 0 && (
        <details className="warnings">
          <summary>Some paths could not be read</summary>
          <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </details>
      )}
    </aside>
  )

}
