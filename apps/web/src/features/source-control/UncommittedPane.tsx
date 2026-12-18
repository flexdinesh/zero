import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"

import type { StageState } from "@zero/contracts"
import { Button } from "../../components/ui/button.tsx"
import { Checkbox } from "../../components/ui/checkbox.tsx"
import { ListRow } from "../../components/ui/list-row.tsx"
import { StatusMessage } from "../../components/ui/notice.tsx"
import { Chevron } from "../../components/ui/section-toggle.tsx"
import { useRowWindow } from "../../components/ui/use-row-window.ts"
import { FileIcon, FolderIcon } from "../../components/FileIcon.tsx"
import { changesTree, type ChangesRow } from "./changes-tree.ts"
import { combinedStage, listedChanges, stageChecked, stageTitle, stageWords } from "./commit-model.ts"
import { CommitComposer } from "./CommitComposer.tsx"
import { displayOrder, statusLetters, statusNames, type CompareFile, type FileList } from "./compare-files.ts"
import type { ChangesView } from "./source-control-layout.ts"
import { fileParts } from "./source-control-panes.ts"
import type { CollapseRequest } from "./FilesTree.tsx"
import { FileStatsText } from "./DiffStatsText.tsx"
import { pureRename } from "./diff-stats.ts"
import { statsLabel, type CompareStats } from "./use-compare-stats.ts"
import type { CommittingState } from "./use-committing.ts"

interface UncommittedPaneProps {
  project: string
  branch: string
  committing: CommittingState
  list: FileList
  // stagedOnly are changes only the index holds (decision 0209).
  stagedOnly: readonly CompareFile[]
  stats: CompareStats | null
  warnings: readonly string[]
  view: ChangesView
  // activePath is the Uncommitted review's current file (decision 0137).
  activePath: string
  visible: boolean
  mobile: boolean
  collapseRequest: CollapseRequest | null
  onExpandedChange(expanded: boolean): void
  // onOpen reviews a file; focusDocument moves focus to the review.
  onOpen(path: string, focusDocument: boolean): void
  onRetry(): void
}

// UncommittedPane lists the working tree's changes (decision 0040): a flat
// list of names and folders by default, or a tree. Opening a file shows it in
// the Uncommitted review; its checkbox stages it, and the composer below
// commits what is staged (decision 0209).
export function UncommittedPane({
  activePath, branch, collapseRequest, committing, list, mobile, project, stagedOnly, stats, view, visible, warnings, onExpandedChange, onOpen, onRetry,
}: UncommittedPaneProps) {
  const files = list.kind === "ready" ? list.files : undefined
  const listed = useMemo(() => files && listedChanges(files, stagedOnly), [files, stagedOnly])
  return (
    <div className="changes-pane">
      {list.kind === "loading" && <div className="source-control-message"><StatusMessage>Reading changes…</StatusMessage></div>}
      {list.kind === "error" && (
        <div className="source-control-message" role="alert">
          <StatusMessage tone="error">{list.message}</StatusMessage>
          <Button variant="outline" onClick={onRetry}>Retry</Button>
        </div>
      )}
      {listed && listed.files.length === 0 && (
        <div className="source-control-message changes-empty"><StatusMessage>No changes since last commit.</StatusMessage></div>
      )}
      {list.kind === "ready" && list.truncated && (
        <div className="source-control-message"><StatusMessage>Showing the first {list.files.length.toLocaleString()} changes.</StatusMessage></div>
      )}
      {listed && <ChangedFiles key={view} files={listed.files} indexOnly={listed.indexOnly} view={view} stats={stats} activePath={activePath}
        visible={visible} mobile={mobile} committing={committing} collapseRequest={collapseRequest} onExpandedChange={onExpandedChange} onOpen={onOpen} />}
      {warnings.length > 0 && (
        <details className="warnings">
          <summary>Some paths could not be read</summary>
          <ul>{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
        </details>
      )}
      {list.kind === "ready" && <CommitComposer project={project} branch={branch} committing={committing} />}
    </div>
  )
}

interface ChangedFilesProps {
  files: readonly CompareFile[]
  indexOnly: ReadonlySet<string>
  view: ChangesView
  stats: CompareStats | null
  activePath: string
  visible: boolean
  mobile: boolean
  committing: CommittingState
  collapseRequest: CollapseRequest | null
  onExpandedChange(expanded: boolean): void
  onOpen(path: string, focusDocument: boolean): void
}

const allOpen: ReadonlySet<string> = new Set()
const indexOnlyTitle = "Staged, but the working copy matches the last commit again"

// ChangedFiles lists changed files as VS Code's list and tree views do: click
// or Space opens and keeps focus; Enter and double-click move it to the
// review; S stages. Rows follow the review's order, the Files tree's
// (decision 0117). Each row's checkbox sits beside the row itself, which is
// the option or tree item.
function ChangedFiles({
  activePath, collapseRequest, committing, files: changed, indexOnly, mobile, stats, view, visible, onExpandedChange, onOpen,
}: ChangedFilesProps) {
  const tree = view === "tree"
  // Folders open by default; only ones the user closed stay closed.
  const [closed, setClosed] = useState(allOpen)
  const { rows, folders } = useMemo((): { rows: ChangesRow[]; folders: string[] } => tree ? changesTree(changed, closed) : {
    rows: displayOrder(changed).map((file) => ({ kind: "file", path: file.path, name: fileParts(file.path).name, depth: 0, parent: "", file })), folders: [],
  }, [changed, closed, tree])
  const [answered, setAnswered] = useState(collapseRequest?.id ?? 0)
  if (collapseRequest && collapseRequest.id !== answered) {
    setAnswered(collapseRequest.id)
    setClosed(collapseRequest.expand ? allOpen : new Set(folders))
  }
  const anyOpen = folders.length === 0 || folders.some((folder) => !closed.has(folder))
  useLayoutEffect(() => { if (tree) onExpandedChange(anyOpen) }, [anyOpen, onExpandedChange, tree])

  const keys = useMemo(() => rows.map((row) => row.path), [rows])
  const parents = useMemo(() => new Map(rows.map((row): [string, string] => [row.path, row.parent])), [rows])
  const desktopScroll = useRef<HTMLDivElement>(null)
  const focusHeader = useCallback(() => desktopScroll.current?.closest(".scm-pane")
    ?.querySelector<HTMLElement>(".scm-pane-toggle")?.focus(), [])
  const parentKey = useCallback((key: string) => parents.get(key) ?? "", [parents])
  const rowWindow = useRowWindow({ keys, scroll: desktopScroll, sharedScroll: mobile,
    visible, selectedKey: activePath, parentKey, onEmptyFocus: focusHeader })
  const { focusRow, positions, tabKey: tabPath } = rowWindow

  const setOpen = (path: string, open: boolean) => setClosed((previous) => {
    const next = new Set(previous)
    if (open) next.delete(path)
    else next.add(path)
    return next
  })
  const { stage, stageBlocked, staging } = committing
  const stageOf = (path: string): StageState => staging.stages.get(path) ?? "none"
  const rowStage = (row: ChangesRow) => row.kind === "folder" ? combinedStage(row.files.map((file) => stageOf(file.path))) : stageOf(row.path)
  const toggleStage = (row: ChangesRow) => {
    if (stageBlocked) return
    const on = rowStage(row) !== "all" && !(row.kind === "file" && indexOnly.has(row.path))
    stage(row.kind === "folder" ? row.files.map((file) => file.path) : [row.path], on)
  }
  const activate = (row: ChangesRow, focusDocument: boolean) => {
    if (row.kind === "folder") setOpen(row.path, !row.open)
    else if (!indexOnly.has(row.path)) onOpen(row.path, focusDocument)
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const index = positions.get(tabPath) ?? -1
    const row = rows[index]
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)]
      if (next) focusRow(next.path)
    } else if (event.key === "Home" || event.key === "End") {
      const next = event.key === "Home" ? rows[0] : rows.at(-1)
      if (next) focusRow(next.path)
    } else if (tree && event.key === "ArrowRight") {
      const next = rows[index + 1]
      if (row?.kind === "folder" && !row.open) setOpen(row.path, true)
      else if (row?.kind === "folder" && next) focusRow(next.path)
    } else if (tree && event.key === "ArrowLeft") {
      if (row?.kind === "folder" && row.open) setOpen(row.path, false)
      else if (row?.parent) focusRow(row.parent)
    } else if (event.key === " " || event.key === "Enter") {
      if (row) activate(row, event.key === "Enter")
    } else if (event.key === "s") {
      if (row) toggleStage(row)
    } else {
      return
    }
    event.preventDefault()
  }

  return (
    <div ref={desktopScroll} className="changes-scroll" hidden={!changed.length}>
      <div ref={rowWindow.region} className="changes-list row-window" role={tree ? "tree" : "listbox"} aria-label="Uncommitted changes"
        style={rowWindow.regionStyle} data-windowed={rowWindow.windowed || undefined} onKeyDown={onKeyDown}
        onFocusCapture={rowWindow.onFocus} onBlurCapture={rowWindow.onBlur}>
        <div ref={rowWindow.estimateProbe} className="row-window-estimate" aria-hidden="true" />
        {rowWindow.indexes.map((index) => {
          const row = rows[index]
          if (!row) return null
          const rowState = rowStage(row)
          return (
            <div key={row.path} role="presentation" className="changes-item" style={rowWindow.rowStyle(index)}>
              <ChangedRow row={row} tree={tree} stage={rowState} stats={stats} selected={row.path === activePath} indexOnly={indexOnly.has(row.path)}
                position={index + 1} count={rows.length} tabStop={row.path === tabPath} onActivate={(focusDocument) => activate(row, focusDocument)} />
              <Checkbox className="changes-stage" tabIndex={-1} checked={stageChecked(rowState)} label={`Stage ${row.path.replace(/\/$/, "")}`}
                title={indexOnly.has(row.path) ? `${indexOnlyTitle}: unstage (S)` : stageTitle(rowState)}
                disabledReason={stageBlocked || undefined} onCheckedChange={() => toggleStage(row)} />
            </div>
          )
        })}
      </div>
    </div>
  )
}

interface ChangedRowProps {
  row: ChangesRow
  tree: boolean
  stage: StageState
  stats: CompareStats | null
  selected: boolean
  indexOnly: boolean
  position: number
  count: number
  tabStop: boolean
  // onActivate opens the file, or opens and closes the folder.
  onActivate(focusDocument: boolean): void
}

function ChangedRow({ count, indexOnly, position, row, selected, stage, stats, tabStop, tree, onActivate }: ChangedRowProps) {
  const staged = stageWords(stage)
  const common = { tabIndex: tabStop ? 0 : -1, "data-path": row.path, "data-window-key": row.path, "aria-keyshortcuts": "s", className: "changes-row" }
  const depth = row.depth > 0 && <span className="changes-row-depth" style={{ width: `calc(${row.depth} * var(--space-3))` }} aria-hidden="true" />
  if (row.kind === "folder") {
    return (
      <ListRow {...common} indent="nested" role="treeitem" aria-level={row.depth + 1} aria-expanded={row.open} aria-label={row.name} aria-description={staged || undefined}
        title={row.path} onClick={() => onActivate(false)}>
        {depth}
        <Chevron />
        <FolderIcon open={row.open} />
        <span className="changes-row-name">{row.name}</span>
      </ListRow>
    )
  }
  const { file } = row
  const fileStats = stats?.byPath.get(file.path)
  // A rename without line changes says so in its status already.
  const renamed = pureRename(fileStats, file.oldPath)
  const lines = renamed ? "" : statsLabel(fileStats)
  const words = [statusNames[file.status], lines, staged].filter(Boolean).join(", ")
  const item = tree
    ? { role: "treeitem", "aria-level": row.depth + 1, "aria-label": row.name, "aria-description": words }
    : { role: "option", "aria-posinset": position, "aria-setsize": count, "aria-label": `${file.path}, ${words}` }
  return (
    <ListRow {...common} {...item} indent="nested" aria-selected={selected} selected={selected} aria-disabled={indexOnly || undefined} data-status={file.status}
      title={indexOnly ? `${file.path}\n${indexOnlyTitle}` : file.oldPath ? `${file.path}\nRenamed from ${file.oldPath}` : file.path}
      onClick={() => onActivate(false)} onDoubleClick={() => onActivate(true)}>
      {depth}
      {tree && <span className="changes-row-twist" aria-hidden="true" />}
      <FileIcon path={file.path} />
      <span className="changes-row-name">{row.name}</span>
      <span className="changes-row-folder">{tree ? "" : fileParts(file.path).folder}</span>
      {stage === "partial" && <span className="changes-row-partial">changed</span>}
      {(lines || renamed) && <span className="changes-row-stats"><FileStatsText stats={fileStats} oldPath={file.oldPath} /></span>}
      <span className="commit-file-status" data-status={file.status} aria-hidden="true">{statusLetters[file.status]}</span>
    </ListRow>
  )
}
