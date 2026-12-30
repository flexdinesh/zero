import { ChevronsDownUpIcon, ChevronsUpDownIcon, EyeOffIcon, FunnelIcon, PanelRightCloseIcon, XIcon } from "lucide-react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"

import { Badge } from "../../components/ui/badge.tsx"
import { Button } from "../../components/ui/button.tsx"
import { DialogShell } from "../../components/ui/dialog-shell.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { StatusMessage } from "../../components/ui/notice.tsx"
import { TextField } from "../../components/ui/text-field.tsx"
import { ToggleButton } from "../../components/ui/toggle-button.tsx"
import { useResizeDrag } from "../../lib/use-resize-drag.ts"
import { emptyFilterMessage, filesFilterActive, filterFiles } from "./files-filter.ts"
import { FilesTree, type CollapseRequest } from "./FilesTree.tsx"
import { clampRailWidth, defaultRailWidth, minimumRailWidth, maximumRailWidth } from "./source-control-layout.ts"
import type { CompareData } from "./use-compare-data.ts"

interface FilesListProps {
  data: CompareData | null
  activePath: string
  itemHeight: number
  // marked are files with uncommitted edits in a branch review that
  // includes them (decision 0051).
  marked?: ReadonlySet<string>
  // viewed says whether the review's Viewed mark holds for a file.
  viewed(path: string): boolean
  // threads counts each file's open feedback threads (decision 0120).
  threads?: ReadonlyMap<string, number>
  // hideViewed leaves viewed files out of the tree; saved per browser.
  hideViewed: boolean
  onHideViewedChange(hide: boolean): void
  // close is the header's dismiss action: hide the rail, or close the sheet.
  close: ReactNode
  onOpen(path: string, focusDocument: boolean): void
}

// FilesList is a review's files as a tree under a header with a count and
// Expand/Collapse All Folders (decision 0040), and a path filter with Hide
// viewed (decision 0117).
function FilesList({ activePath, close, data, hideViewed, itemHeight, marked, threads, viewed, onHideViewedChange, onOpen }: FilesListProps) {
  const [anyExpanded, setAnyExpanded] = useState(true)
  const [collapseRequest, setCollapseRequest] = useState<CollapseRequest | null>(null)
  const [query, setQuery] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const list = data?.list
  const files = useMemo(() => list?.kind === "ready" ? list.files : [], [list])
  const filter = useMemo(() => ({ query, hideViewed }), [hideViewed, query])
  const shown = useMemo(() => filterFiles(files, filter, viewed), [files, filter, viewed])
  const filtering = filesFilterActive(filter)
  return <>
    <div className="review-rail-header">
      <h2 className="review-rail-title">Files</h2>
      {list?.kind === "ready" && (
        <Badge aria-label={`${files.length.toLocaleString()} ${files.length === 1 ? "file" : "files"}`}>
          {files.length.toLocaleString()}{list.truncated ? "+" : ""}
        </Badge>
      )}
      <span className="review-rail-actions">
        <IconButton size="xs" label={anyExpanded ? "Collapse All Folders" : "Expand All Folders"}
          icon={anyExpanded ? <ChevronsDownUpIcon aria-hidden="true" /> : <ChevronsUpDownIcon aria-hidden="true" />}
          disabled={shown.length === 0}
          onClick={() => setCollapseRequest({ expand: !anyExpanded, id: (collapseRequest?.id ?? 0) + 1 })} />
        {close}
      </span>
    </div>
    {files.length > 0 && (
      <div className="review-rail-filter">
        <TextField inputRef={input} icon={<FunnelIcon />} type="text" aria-label="Filter files by path" placeholder="Filter files"
          value={query} spellCheck={false} autoComplete="off" autoCapitalize="off"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || !query) return
            event.preventDefault()
            event.stopPropagation()
            setQuery("")
          }}
          trailing={<>
            <span className="review-rail-filter-count" role="status">
              {filtering && <>
                <span aria-hidden="true">{shown.length.toLocaleString()} / {files.length.toLocaleString()}</span>
                <span className="visually-hidden">{shown.length.toLocaleString()} of {files.length.toLocaleString()} files shown</span>
              </>}
            </span>
            {query && <IconButton size="xs" label="Clear filter" icon={<XIcon aria-hidden="true" />}
              onClick={() => {
                setQuery("")
                input.current?.focus()
              }} />}
            <ToggleButton label="Hide viewed files" pressed={hideViewed} onPressedChange={onHideViewedChange}>
              <EyeOffIcon aria-hidden="true" />
            </ToggleButton>
          </>} />
      </div>
    )}
    <div className="review-rail-body">
      {(!list || list.kind === "loading") && <div className="source-control-message"><StatusMessage>Loading files…</StatusMessage></div>}
      {list?.kind === "error" && (
        <div className="source-control-message" role="alert">
          <StatusMessage tone="error">{list.message}</StatusMessage>
          <Button variant="outline" onClick={data?.retry}>Retry</Button>
        </div>
      )}
      {list?.kind === "ready" && files.length === 0 && <div className="source-control-message"><StatusMessage>No file changes.</StatusMessage></div>}
      {files.length > 0 && shown.length === 0 && (
        <div className="source-control-message"><StatusMessage>{emptyFilterMessage(filter)}</StatusMessage></div>
      )}
      {shown.length > 0 && (
        <FilesTree key={itemHeight} files={shown} stats={data?.stats?.byPath ?? null} marked={marked} activePath={activePath} itemHeight={itemHeight}
          viewed={viewed} threads={threads} label="Files in this review" collapseRequest={collapseRequest} onExpandedChange={setAnyExpanded} onOpen={onOpen} />
      )}
    </div>
  </>
}

const widthStep = 1

interface ReviewFilesRailProps extends Omit<FilesListProps, "close"> {
  // width is the rail's width in rem.
  width: number
  onResize(width: number): void
  onResetWidth(): void
  onHide(): void
}

function remSize(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize)
  return Number.isFinite(size) && size > 0 ? size : 16
}

// ReviewFilesRail is a commit, range, or branch review's files beside its
// diffs: full height, resizable from its leading edge, and hideable.
export function ReviewFilesRail({ width, onHide, onResetWidth, onResize, ...list }: ReviewFilesRailProps) {
  const rail = useRef<HTMLElement>(null)
  const separator = useRef<HTMLDivElement>(null)
  const drag = useResizeDrag()
  const { finish } = drag
  const apply = useCallback((next: number) => {
    if (rail.current) rail.current.style.width = `${next}rem`
    separator.current?.setAttribute("aria-valuenow", String(Math.round(next)))
  }, [])
  useLayoutEffect(() => {
    finish()
    apply(width)
  }, [apply, finish, width])
  return (
    <aside ref={rail} className="review-rail" aria-label="Review files">
      <div ref={separator} className="review-rail-resizer" role="separator" aria-orientation="vertical" aria-label="Resize review files"
        aria-valuemin={minimumRailWidth} aria-valuemax={maximumRailWidth} tabIndex={0}
        onDoubleClick={() => { finish(); apply(defaultRailWidth); onResetWidth() }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
          event.preventDefault()
          if (!drag.isResizing()) onResize(width + (event.key === "ArrowLeft" ? widthStep : -widthStep))
        }}
        onPointerDown={(event) => {
          drag.start(event, () => {
            const element = rail.current
            const parent = element?.parentElement
            if (!element || !parent || element.getClientRects().length === 0) return null
            const rem = remSize()
            const x = event.clientX
            let preview = width
            return {
              geometry: [parent],
              // The leading edge grows left. Rem is measured once per drag.
              move: (next) => { preview = clampRailWidth(width + (x - next.clientX) / rem) },
              render: () => apply(preview),
              commit: () => onResize(preview),
            }
          })
        }}
        onPointerMove={drag.move}
        onPointerUp={drag.stop}
        onPointerCancel={drag.stop}
        onLostPointerCapture={drag.stop} />
      <div className="review-rail-panel">
        <FilesList {...list}
          close={<IconButton size="xs" label="Hide Files" icon={<PanelRightCloseIcon aria-hidden="true" />} onClick={() => { finish(); onHide() }} />} />
      </div>
    </aside>
  )
}

interface ReviewFilesSheetProps extends Omit<FilesListProps, "close"> {
  open: boolean
  onClose(): void
}

// ReviewFilesSheet is the rail on phones: a bottom sheet the toolbar's Files
// button opens; choosing a file jumps to it and closes the sheet.
export function ReviewFilesSheet({ open, onClose, onOpen, ...list }: ReviewFilesSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])
  return (
    <DialogShell ref={dialog} variant="sheet" className="review-sheet" aria-label="Review files"
      onClose={onClose} onClick={(event) => { if (event.target === dialog.current) onClose() }}>
      {open && <FilesList {...list}
        close={<IconButton size="xs" label="Close files" icon={<XIcon aria-hidden="true" />} onClick={onClose} />}
        onOpen={(path, focusDocument) => {
          onOpen(path, focusDocument)
          onClose()
        }} />}
    </DialogShell>
  )
}
