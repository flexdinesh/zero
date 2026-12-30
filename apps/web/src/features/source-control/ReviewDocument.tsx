import {
  Virtualizer, VirtualizedFileDiff,
  type DiffLineAnnotation, type FileDiffMetadata, type LineDiffTypes, type SelectedLineRange,
  type SelectionSide,
} from "@pierre/diffs"
import {
  FileDiff, VirtualizerContext, WorkerPoolContextProvider, useWorkerPool,
  type FileDiffOptions, type WorkerInitializationRenderOptions, type WorkerPoolOptions,
} from "@pierre/diffs/react"
import workerUrl from "@pierre/diffs/worker/worker.js?worker&url"
import { CheckIcon, FileInputIcon, MessageSquarePlusIcon } from "lucide-react"
import {
  createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject,
} from "react"

import { Button } from "@/components/ui/button"
import { Notice, StatusMessage } from "@/components/ui/notice"
import { scrollbarPressEvent } from "@/components/ui/overlay-scrollbars"

import { FileIcon } from "../../components/FileIcon.tsx"
import { Chevron } from "../../components/ui/section-toggle.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { SegmentedControl, SegmentedItem } from "../../components/ui/segmented-control.tsx"
import { Checkbox } from "../../components/ui/checkbox.tsx"
import { ToggleButton } from "../../components/ui/toggle-button.tsx"
import type { FileStats, LineDiff, StageState } from "@zero/contracts"
import { formatBytes } from "../../lib/format-bytes.ts"
import { shortHash } from "../../lib/commit-hash.ts"
import { lineReference } from "../../lib/line-selection.ts"
import { MAIN_THREAD_MAX_CHARACTERS } from "../../highlighting/highlight-thread.ts"
import { useSettings } from "../../settings/SettingsProvider.tsx"
import type { FileLookup } from "../../workspace/workspace-memory.ts"
import { useTheme } from "../../settings/ThemeProvider.tsx"
import { uiScale } from "../../settings/settings.ts"
import { LineCopyButton } from "../documents/SourceDocument.tsx"
import { emptyFeedbackFile, type FeedbackFileThreads } from "../feedback/feedback-index.ts"
import type { CodeThread } from "../feedback/feedback-model.ts"
import { stageChecked, stageTitle } from "./commit-model.ts"
import { commitDate, type Compare, type CompareName } from "./compare.ts"
import { displayOrder, statusLetters, statusNames, type CompareFile } from "./compare-files.ts"
import { binaryChangeLabel } from "./diff-content.ts"
import {
  changeCursor, changePosition, changeSelection, diffChanges, fileOrder, gapForLine, hunkInFile, type ChangeCursor, type ChangePosition,
} from "./diff-hunks.ts"
import { diffLineAnchor, diffLineTarget, type DiffLineTarget } from "./diff-line-selection.ts"
import { diffMetrics } from "./diff-metrics.ts"
import { effectiveDiffStyle, type DiffOptions, type InlineChanges } from "./diff-options.ts"
import { DiffStatsText, FileStatsText } from "./DiffStatsText.tsx"
import { DIFF_CSS, DIFF_THEME } from "./diff-theme.ts"
import type { CollapseRequest } from "./FilesTree.tsx"
import { ImageDiff, ImageDiffProvider } from "./ImageDiff.tsx"
import { createReviewDiffs, type ReviewDiffs, useReviewDiff, type RenderedDiff } from "./review-diffs.ts"
import { createPinRender, createReviewRenderHandler, pinSettled, pinWait } from "./review-pin.ts"
import { adjacentFile, nextUnviewed, reviewKeyCommand, reviewKeyShortcuts, type ReviewKeyCommand } from "./review-keys.ts"
import type { ViewedState } from "./review-viewed.ts"
import type { CommittingState } from "./use-committing.ts"
import type { CompareData } from "./use-compare-data.ts"
import { statsLabel, totals } from "./use-compare-stats.ts"
import { createRenderListeners, useReviewFind } from "./use-review-find.ts"

export { releaseDiffResources } from "./diff-resources.ts"

// One zero theme serves both polarities; themeType picks the scheme.
const theme = { light: DIFF_THEME, dark: DIFF_THEME }

// Highlights tokenizes small diffs on the main thread; larger ones go to two
// locally bundled workers while a review is shown (decision 0029).
const poolOptions: WorkerPoolOptions = {
  workerFactory: () => new Worker(workerUrl, { type: "module" }),
  poolSize: 2,
  mainThreadMaxCharacters: MAIN_THREAD_MAX_CHARACTERS,
}

// Sections within this distance of the viewport begin reading their diffs.
const nearMargin = "1600px 0px"

// revealTop is where a revealed line lands: the pane's top third, as in Source.
const revealTop = 1 / 3

function lineDiffType(inline: InlineChanges): LineDiffTypes {
  return inline === "word" ? "word-alt" : inline
}

// ReviewSelection is the selected lines and the file they belong to.
export interface ReviewSelection {
  path: string
  lines: SelectedLineRange | null
}

// ReviewAnnotation is a full-width zone in a file's diff after a line on
// side, or at the file's top when line is 0, e.g. a walkthrough step's
// narration. render reads the side's lines by number; it gets null when the
// review has no such file, and then shows at the review's top.
export interface ReviewAnnotation {
  path: string
  side: SelectionSide
  line: number
  render(lineAt: ((line: number) => string | undefined) | null): ReactNode
}

// ReviewZone is a band in a file's diff after a line on side, or under the
// file's band when line is 0: a feedback thread or the comment composer
// (decision 0120). Several may share a line.
export interface ReviewZone {
  key: string
  side: SelectionSide
  line: number
  node: ReactNode
}

// ReviewComments places feedback threads in a review and starts new ones
// (decision 0120).
export interface ReviewComments {
  files: ReadonlyMap<string, FeedbackFileThreads> | undefined
  showResolved: boolean
  renderThread(thread: CodeThread): ReviewZone
  composer: (ReviewZone & { path: string }) | undefined
  onShowOutdated(path: string): void
  // onComment opens the composer at lines of a side, or for the whole file;
  // absent on a view only server.
  onComment?: (path: string, side: "old" | "new", lines: readonly [number, number] | null) => void
}

const noZones: readonly ReviewZone[] = []
type RenderOptions = Omit<DiffOptions, "showResolved">

// sideLines reads a diff side's lines by number.
function sideLines(fileDiff: FileDiffMetadata | null, side: SelectionSide): (line: number) => string | undefined {
  const lines = fileDiff ? side === "deletions" ? fileDiff.deletionLines : fileDiff.additionLines : []
  return (line) => lines[line - 1]
}

// ReviewStatus is what the status bar shows for the file holding selected
// lines.
export interface ReviewStatus {
  path: string
  target: DiffLineTarget | null
  // change is the stepped change the selection covers, among its file's.
  change: ChangePosition | null
  typeLabel: string
}

interface ReviewDocumentProps {
  project: string
  compare: Compare
  name: CompareName
  data: CompareData | null
  options: DiffOptions
  narrow: boolean
  // scrollRoot is the document pane, which scrolls every section.
  scrollRoot: RefObject<HTMLElement | null>
  // selection comes from the fragment: the file to show and its lines.
  selection: ReviewSelection | null
  // expandRequest opens or closes every file's diff; id repeats a request.
  expandRequest: CollapseRequest | null
  // treeFiles are the project's files; Open File needs a working copy.
  treeFiles: FileLookup
  // viewedState reads a file's Viewed mark against its blob (decision 0117).
  viewedState(path: string, blob: string): ViewedState
  onViewedChange(path: string, blob: string, viewed: boolean): void
  // onSelectLines replaces the fragment; null lines keep only the file.
  onSelectLines(path: string, lines: SelectedLineRange | null): void
  // revealRequest is the last explicit request to show a file (a Files
  // click): it reveals that file again once selected, even after the user
  // scrolled away from it.
  revealRequest: RevealRequest
  onStatus(status: ReviewStatus | null): void
  onOpenFile(path: string): void
  // onAllExpandedChange reports whether any file's diff is open.
  onAllExpandedChange(expanded: boolean): void
  // onRegisterHunkStep hands the toolbar the next/previous change command,
  // and null when the review is gone.
  onRegisterHunkStep(step: HunkStep | null): void
  annotation?: ReviewAnnotation
  // comments places feedback threads and starts new ones (decision 0120).
  comments?: ReviewComments
  // scope offers HEAD's branch review the Committed / + Uncommitted switch
  // (decision 0051); absent for other reviews.
  scope?: ReviewScope
  // marked are files with uncommitted edits, dotted while uncommitted
  // changes are included.
  marked?: ReadonlySet<string>
  // committing stages files of the Uncommitted review (decision 0209).
  committing?: CommittingState
}

// RevealRequest asks to reveal path; id makes a repeat request distinct.
export interface RevealRequest {
  id: number
  path: string
}

// ReviewScope is whether a branch review includes the working tree, and how
// many files it changes.
export interface ReviewScope {
  uncommitted: boolean
  count: number
  truncated: boolean
  onChange(uncommitted: boolean): void
}

// A HunkStep selects and reveals the next (1) or previous (-1) change,
// crossing into other files (decisions 0034, 0035, 0124).
export type HunkStep = (direction: 1 | -1) => void

// A ShownDiff is a rendered file diff, which places and expands its rows.
export interface ShownDiff {
  rendered: RenderedDiff
  // lineBox is a line's box in the pane's scroll content, null when unplaced.
  lineBox(side: SelectionSide, line: number): { top: number; height: number } | null
  // expandTo opens the collapsed gap holding a line, whole.
  expandTo(side: SelectionSide, line: number): void
  // lineShown is whether a new-side line shows, outside collapsed gaps.
  lineShown(line: number): boolean
}

// ShownContext reports resident diffs and completed row renders.
type ShownEvent = { path: string } & (
  | { kind: "register"; view: ShownDiff }
  | { kind: "remove" }
  | { kind: "render" }
)
type ReportShown = (event: ShownEvent) => void
const ShownContext = createContext<ReportShown>(() => {})

// OpenOverride is the user's choice to open or close a file, made at blob;
// a new blob lets it lapse, so a file changed since viewed opens again.
interface OpenOverride {
  open: boolean
  blob: string
}

function isTextField(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [contenteditable=true]") !== null)
}

// inReview is whether a key press belongs to the review: focus in its pane,
// its toolbar, or its Files rail, or nowhere in particular.
function inReview(target: EventTarget | null, root: HTMLElement): boolean {
  if (target === document.body) return true
  return target instanceof Node && (root.contains(target) || (target instanceof Element && target.closest(".review-rail, .diff-toolbar") !== null))
}

// ObserveContext shares one IntersectionObserver across sections.
type Observe = (element: Element, onNear: (near: boolean) => void) => () => void
const ObserveContext = createContext<Observe>(() => () => {})

// ReviewDocument stacks a compare's file diffs in one scroll (decision 0035),
// in the Files tree's order. Sections read their diff as they near the
// viewport; Pierre virtualizes rows while visited renderers stay mounted.
export function ReviewDocument(props: ReviewDocumentProps) {
  // The pool reads these once; later changes go through setRenderOptions.
  const [highlighterOptions] = useState((): WorkerInitializationRenderOptions => ({
    theme, lineDiffType: lineDiffType(props.options.inline), preferredHighlighter: "highlights",
  }))
  return (
    <WorkerPoolContextProvider poolOptions={poolOptions} highlighterOptions={highlighterOptions}>
      <ImageDiffProvider project={props.project}>
        <ReviewBody {...props} />
      </ImageDiffProvider>
    </WorkerPoolContextProvider>
  )
}

function ReviewBody({
  annotation, comments, committing, compare, data, expandRequest, marked, name, narrow, options, project, revealRequest, scope, scrollRoot, selection, treeFiles,
  onAllExpandedChange, onOpenFile, onRegisterHunkStep, onSelectLines, onStatus, onViewedChange, viewedState,
}: ReviewDocumentProps) {
  const pool = useWorkerPool()
  const [diffs] = useState(createReviewDiffs)
  const [virtualizer] = useState(() => new Virtualizer())
  const container = useRef<HTMLDivElement>(null)
  const list = data?.list
  const files = useMemo(() => list?.kind === "ready" ? displayOrder(list.files) : [], [list])
  const stats = data?.stats ?? null
  const blobOf = useCallback((path: string) => stats?.byPath.get(path)?.blob ?? "", [stats])
  const viewed = useCallback((path: string) => viewedState(path, blobOf(path)) === "viewed", [blobOf, viewedState])
  // open overrides a file's default: viewed files start closed, others open.
  // A walkthrough step's file opens and leads; the others start closed
  // (decision 0113). An override lapses when the file's blob changes
  // (decision 0117).
  const [open, setOpen] = useState<ReadonlyMap<string, OpenOverride>>(() => new Map())
  const annotatedPath = annotation?.path ?? ""
  const focused = annotatedPath !== "" && files.some((file) => file.path === annotatedPath)
  const isOpen = useCallback((file: CompareFile) => {
    const blob = blobOf(file.path)
    const override = open.get(file.path)
    if (override && (!override.blob || !blob || override.blob === blob)) return override.open
    return focused ? file.path === annotatedPath : !viewed(file.path)
  }, [annotatedPath, blobOf, focused, open, viewed])
  const setFileOpen = useCallback((path: string, next: boolean) => {
    setOpen((current) => new Map(current).set(path, { open: next, blob: blobOf(path) }))
  }, [blobOf])

  // The pane, not a nested scroller, scrolls, so keyboard scrolling and focus
  // keep working. A fresh load mounts the pane with this review, and layout
  // effects run before the pane's ref is set, so set up in a passive effect;
  // the virtualizer queues children that connect first. The virtualizer
  // anchors the scroll itself as rows render, so the browser's own anchoring
  // stays off while it runs: in WebKit the two disagree, and each scrolls back
  // what the other moved (decision 0111).
  useEffect(() => {
    const root = scrollRoot.current
    if (!root) return
    virtualizer.setup(root, container.current ?? undefined)
    root.style.overflowAnchor = "none"
    return () => {
      root.style.removeProperty("overflow-anchor")
      virtualizer.cleanUp()
    }
  }, [scrollRoot, virtualizer])

  // scrollPane scrolls the pane through the virtualizer, which places files
  // by a cached scroll position. A plain scrollTo updates that cache only
  // when the scroll event arrives, and WebKit sends it after the
  // virtualizer's next frame: that frame then measures files from the old
  // position, off by the jump, and renders none of the target's rows. So
  // the cache is marked stale first, as the virtualizer's own scroll fixes
  // do. Before setup there is nothing to place yet.
  const scrollPane = useCallback((root: HTMLElement, top: number) => {
    if (!virtualizer.getRoot()) {
      root.scrollTo({ top })
      return
    }
    virtualizer.markDOMDirty()
    virtualizer.scrollTo({ top })
  }, [virtualizer])

  // Workers render with pool-wide options, so inline emphasis goes there.
  const inline = lineDiffType(options.inline)
  useEffect(() => {
    pool?.setRenderOptions({ theme, lineDiffType: inline }).catch(() => {
      // A stopped pool falls back to main-thread highlighting.
    })
  }, [inline, pool])

  // One observer tells sections when they near the viewport.
  const observers = useRef(new Map<Element, (near: boolean) => void>())
  const [observer, setObserver] = useState<IntersectionObserver | null>(null)
  // Passive, like the virtualizer's setup, so the pane's ref is set.
  useEffect(() => {
    const root = scrollRoot.current
    if (!root) return
    const next = new IntersectionObserver((entries) => {
      for (const entry of entries) observers.current.get(entry.target)?.(entry.isIntersecting)
    }, { root, rootMargin: nearMargin })
    setObserver(next)
    return () => next.disconnect()
  }, [scrollRoot])
  const observe = useCallback<Observe>((element, onNear) => {
    if (!observer) return () => {}
    observers.current.set(element, onNear)
    observer.observe(element)
    return () => {
      observers.current.delete(element)
      observer.unobserve(element)
    }
  }, [observer])

  // Expand or Collapse All sets every file once per request.
  const [applied, setApplied] = useState(expandRequest?.id ?? 0)
  if (expandRequest && expandRequest.id !== applied) {
    setApplied(expandRequest.id)
    setOpen(new Map(files.map((file): [string, OpenOverride] => [file.path, { open: expandRequest.expand, blob: blobOf(file.path) }])))
  }
  const anyOpen = files.some(isOpen)
  useEffect(() => onAllExpandedChange(anyOpen), [anyOpen, onAllExpandedChange])

  // Rendered diffs, by path; a pin repins when the pinned file's diff shows.
  const shown = useRef(new Map<string, ShownDiff>())
  const repin = useRef<{ path: string; pin(): void } | null>(null)
  // Find in file follows every diff's renders (decision 0172).
  const [rendersOf] = useState(createRenderListeners)
  const registerShown = useCallback<ReportShown>((event) => {
    if (event.kind === "register") shown.current.set(event.path, event.view)
    else if (event.kind === "remove") shown.current.delete(event.path)
    if (event.kind !== "remove" && repin.current?.path === event.path) repin.current.pin()
    rendersOf.notify(event.path)
  }, [rendersOf])

  // A review hidden behind another tab keeps its scroll; the pane scrolls
  // other documents meanwhile, so showing it again restores it (decision
  // 0048). Layout effects run before the passive ones that read the scroll.
  const kept = useRef<number | null>(null)
  useLayoutEffect(() => {
    const root = scrollRoot.current
    if (!root) return
    if (kept.current !== null) root.scrollTo({ top: kept.current })
    const save = () => { kept.current = root.scrollTop }
    root.addEventListener("scroll", save, { passive: true })
    return () => root.removeEventListener("scroll", save)
  }, [scrollRoot])

  // The fragment's file scrolls into view when it changes, and stays pinned
  // there while diffs above it load and grow, until the user scrolls. Its
  // lines, once their diff shows, land near the top third with their
  // collapsed gaps open (decision 0034), unless already in view. A gutter
  // selection is where the pointer is, so it never scrolls. Showing a hidden
  // review again at the fragment it last revealed, or the file list
  // reloading, pins it again only if the user had not scrolled away
  // (decision 0048); a reveal request (a Files click) always does. The pin
  // also ends once the reveal settles: WebKit sends no input for a scrollbar
  // drag or a kinetic scroll, and after that nothing pulls the pane back
  // (decision 0135). The fragment's file is the review's current file;
  // scrolling never changes it (decision 0137).
  const target = selection?.path ?? ""
  const anchor = selection?.lines ? diffLineAnchor(selection.lines) : ""
  const latestLines = useRef(selection?.lines ?? null)
  useLayoutEffect(() => { latestLines.current = selection?.lines ?? null })
  // pointer is the last gutter selection as `path#anchor`.
  const pointer = useRef("")
  // revealed is the fragment last revealed, as `path#anchor`, and whether
  // its pin ended, by user input or by settling.
  const revealed = useRef({ key: "", released: false })
  const ready = files.length > 0
  // handledRequest is the id of the last reveal request acted on; a request
  // waits until the fragment selects its file.
  const handledRequest = useRef(revealRequest.id)
  const request = revealRequest.path === target ? revealRequest.id : 0
  // Choosing a file opens it, including an explicit request for the already
  // selected file. Refreshes and manual collapse leave the override alone.
  const [openedReveal, setOpenedReveal] = useState({ key: "", request: 0 })
  const revealKey = `${target}#${anchor}`
  if (!target && openedReveal.key) setOpenedReveal({ key: "", request: 0 })
  if (ready && target && files.some((file) => file.path === target)
    && (openedReveal.key !== revealKey || (request !== 0 && openedReveal.request !== request))) {
    setOpenedReveal({ key: revealKey, request })
    setFileOpen(target, true)
  }
  useEffect(() => {
    const root = scrollRoot.current
    const content = container.current
    if (!target) {
      revealed.current = { key: "", released: false }
      return
    }
    if (!ready || !root || !content) return
    const key = `${target}#${anchor}`
    const requested = request !== 0 && handledRequest.current !== request
    if (requested) handledRequest.current = request
    const fromPointer = pointer.current === key
    pointer.current = ""
    const scrolledAway = revealed.current.key === key && revealed.current.released
    revealed.current = { key, released: false }
    if (!requested && (fromPointer || scrolledAway)) {
      revealed.current.released = true
      return
    }
    // place is where the pinned file or line sits in the scroll content;
    // expanding opens the line's collapsed gaps first.
    const place = (expand: boolean) => {
      const section = content.querySelector(`[data-review-path="${CSS.escape(target)}"]`)
      if (!(section instanceof HTMLElement)) return null
      const range = latestLines.current
      const view = shown.current.get(target)
      if (range && view) {
        const side = range.side ?? "additions"
        if (expand) {
          view.expandTo(side, range.start)
          view.expandTo(range.endSide ?? side, range.end)
        }
        const box = view.lineBox(side, range.start)
        if (box) return { top: box.top - root.clientHeight * revealTop, line: box }
      }
      return { top: section.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop, line: null }
    }
    const line = place(true)?.line
    if (line && line.top >= root.scrollTop && line.top + line.height <= root.scrollTop + root.clientHeight) return
    // clock times the pin: a content size change or the pinned diff showing
    // restarts the quiet wait (review-pin.ts).
    const clock = { pinnedAt: performance.now(), changedAt: performance.now() }
    let timer = 0
    const settle = () => {
      window.clearTimeout(timer)
      const now = performance.now()
      const state = { ...clock, shows: shown.current.has(target) }
      if (!pinSettled(now, state)) {
        timer = window.setTimeout(settle, pinWait(now, state))
        return
      }
      // Resize/render callbacks can still be queued when this timer runs.
      // Place the target from current geometry and refresh the virtual window
      // before release cancels their pending correction, even at the same top.
      placeTarget(true)
      end()
    }
    const placeTarget = (refreshWindow: boolean) => {
      const top = place(true)?.top
      if (top !== undefined) {
        const reachable = Math.max(0, Math.min(top, root.scrollHeight - root.clientHeight))
        if (refreshWindow || Math.abs(root.scrollTop - reachable) > 1) scrollPane(root, reachable)
      }
    }
    const pin = () => {
      clock.changedAt = performance.now()
      placeTarget(false)
      settle()
    }
    const renderPin = createPinRender(pin, {
      request: (callback) => window.requestAnimationFrame(callback),
      cancel: (frame) => window.cancelAnimationFrame(frame),
    })
    repin.current = { path: target, pin: renderPin.rendered }
    const observer = new ResizeObserver(pin)
    const events: ReadonlyArray<keyof HTMLElementEventMap> = ["wheel", "pointerdown", "keydown", "touchstart"]
    const release = () => {
      repin.current = null
      renderPin.release()
      window.clearTimeout(timer)
      observer.disconnect()
      for (const type of events) root.removeEventListener(type, onInput)
      root.removeEventListener(scrollbarPressEvent, onPress)
    }
    const end = () => {
      revealed.current.released = true
      release()
    }
    // Line selection and Viewed keep the pin. A fold press changes layout:
    // release before the header can move between pointerdown and click.
    // The pane itself is its native scrollbar; the overlay announces its own.
    const onInput = (event: Event) => {
      const folding = event.target instanceof Element && event.target.closest(".review-file-toggle") !== null
      if (event.type !== "pointerdown" || event.target === root || folding) end()
    }
    const onPress = () => end()
    pin()
    observer.observe(content)
    for (const type of events) root.addEventListener(type, onInput, { passive: true })
    root.addEventListener(scrollbarPressEvent, onPress)
    return release
  }, [anchor, ready, request, scrollPane, scrollRoot, target])

  // Steps walk the open files' changes in order: the next change in the
  // fragment's file (decision 0137), then the first of the next file with
  // any, wrapping past the ends. A step selects the
  // change's rows without context (decision 0124). A file not yet shown is
  // read first.
  const style = effectiveDiffStyle(options, narrow)
  const stepping = useRef<AbortController | null>(null)
  const latestStep = useRef({
    files, isOpen, selection, style, version: data?.version ?? "", ignoreWhitespace: options.ignoreWhitespace, root: scrollRoot.current,
  })
  useLayoutEffect(() => {
    latestStep.current = {
      files, isOpen, selection, style, version: data?.version ?? "", ignoreWhitespace: options.ignoreWhitespace, root: scrollRoot.current,
    }
  })
  const stepHunk = useCallback<HunkStep>((direction) => {
    stepping.current?.abort()
    const controller = new AbortController()
    stepping.current = controller
    const { files: all, isOpen: opened, selection: selected, style: shownStyle, version, ignoreWhitespace, root } = latestStep.current
    const candidates = all.filter(opened)
    const load = async (file: CompareFile): Promise<LineDiff | null> => {
      controller.signal.throwIfAborted()
      const view = shown.current.get(file.path)
      if (view) return view.rendered.lineDiff
      const diff = await diffs.load({ project, compare, file, version, ignoreWhitespace }, controller.signal)
      return diff.kind === "ready" ? diff.rendered?.lineDiff ?? null : null
    }
    // cursor places the step in its first file: at the selection, else below
    // the pane's top.
    const cursor = (path: string, lineDiff: LineDiff, count: number): ChangeCursor => {
      const lines = selected?.path === path ? selected.lines : null
      if (lines) return changeCursor(lineDiff, lines.side ?? "additions", lines.start)
      const view = shown.current.get(path)
      const scrollTop = root?.scrollTop ?? 0
      let below = -1
      for (let index = 0; view && index < count; index++) {
        const first = changeSelection(lineDiff, index, shownStyle)
        const line = first ? view.lineBox(first.side ?? "additions", first.start) : null
        if (line !== null && line.top >= scrollTop) {
          below = index
          break
        }
      }
      return { kind: "before", index: below >= 0 ? below : direction === 1 && !view ? 0 : count }
    }
    const step = async () => {
      const fromPath = selected?.path ?? ""
      const from = candidates.findIndex((file) => file.path === fromPath)
      const start = candidates[from]
      const startDiff = start ? await load(start) : null
      if (start && startDiff) {
        const count = diffChanges(startDiff).length
        const index = hunkInFile(count, cursor(start.path, startDiff, count), direction)
        const next = index === null ? null : changeSelection(startDiff, index, shownStyle)
        if (next) return onSelectLines(start.path, next)
      }
      for (const index of fileOrder(candidates.length, from, direction)) {
        const file = candidates[index]
        const lineDiff = file ? await load(file) : null
        const count = lineDiff ? diffChanges(lineDiff).length : 0
        const next = file && lineDiff && count > 0 ? changeSelection(lineDiff, direction === 1 ? 0 : count - 1, shownStyle) : null
        if (file && next) return onSelectLines(file.path, next)
      }
    }
    step().catch(() => {
      // Aborted by a newer step, changed inputs, or unmount.
    })
  }, [compare, diffs, onSelectLines, project])
  useLayoutEffect(() => () => stepping.current?.abort(), [compare, data?.version, options.ignoreWhitespace, project])

  useLayoutEffect(() => {
    onRegisterHunkStep(stepHunk)
    return () => onRegisterHunkStep(null)
  }, [onRegisterHunkStep, stepHunk])

  useReviewFind({
    project, compare, files, version: data?.version ?? "", ignoreWhitespace: options.ignoreWhitespace,
    expandUnchanged: options.expandUnchanged, diffs, selection, shown, container, scrollRoot, scrollPane, isOpen, setFileOpen,
    renders: rendersOf,
  })

  // goToFile shows a file at the pane's top, as the fragment does. The
  // fragment's own file, already revealed, scrolls there directly.
  const latestGo = useRef({ target, anchor })
  useLayoutEffect(() => { latestGo.current = { target, anchor } })
  const goToFile = useCallback((path: string) => {
    const root = scrollRoot.current
    if (path !== latestGo.current.target || latestGo.current.anchor) return onSelectLines(path, null)
    const section = container.current?.querySelector(`[data-review-path="${CSS.escape(path)}"]`)
    if (!root || !(section instanceof HTMLElement)) return
    scrollPane(root, section.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop)
  }, [onSelectLines, scrollPane, scrollRoot])

  // Marking a file Viewed closes it and moves on to the next file not yet
  // viewed, as a pull request review does (decision 0117).
  const markViewed = useCallback((path: string, next: boolean) => {
    const blob = blobOf(path)
    if (!blob) return
    onViewedChange(path, blob, next)
    setFileOpen(path, !next)
    if (!next) return
    const following = nextUnviewed(files.map((file) => file.path), path, (other) => !viewed(other))
    if (following) goToFile(following)
  }, [blobOf, files, goToFile, onViewedChange, setFileOpen, viewed])

  // The selection's target, as the file holding it reports it, is what c
  // comments on.
  const selectedStatus = useRef<ReviewStatus | null>(null)
  const reportStatus = useCallback((status: ReviewStatus | null) => {
    selectedStatus.current = status
    onStatus(status)
  }, [onStatus])

  // ] and [ go to the next and previous file, and v toggles Viewed on the
  // fragment's file, outside text fields (decisions 0117, 0137); c comments
  // on the selected lines (decision 0120); n and p, or F7 and Shift+F7, step
  // through changes (decision 0124); s stages the fragment's file in
  // Uncommitted (decision 0209). They answer wherever the review keys
  // do, so the toolbar's own buttons keep them working.
  const latestKeys = useRef({ files, target, markViewed, goToFile, viewed, comments, stepHunk, committing })
  useLayoutEffect(() => { latestKeys.current = { files, target, markViewed, goToFile, viewed, comments, stepHunk, committing } })
  useEffect(() => {
    const root = scrollRoot.current
    if (!root) return
    const run = (command: ReviewKeyCommand) => {
      const { files: all, target: path, markViewed: mark, goToFile: go, viewed: isViewed, comments: commenting, stepHunk: stepChange, committing: staged } = latestKeys.current
      if (command === "nextChange" || command === "previousChange") {
        stepChange(command === "nextChange" ? 1 : -1)
        return
      }
      if (command === "comment") {
        const status = selectedStatus.current
        if (commenting?.onComment && status?.target) commenting.onComment(status.path, status.target.side, [status.target.range.start, status.target.range.end])
        return
      }
      if (command === "toggleStaged") {
        if (path && staged && !staged.stageBlocked) staged.stage([path], staged.staging.stages.get(path) !== "all")
        return
      }
      if (command === "toggleViewed") {
        if (path) mark(path, !isViewed(path))
        return
      }
      const next = adjacentFile(all.map((file) => file.path), path, command === "nextFile" ? 1 : -1)
      if (next) go(next)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !inReview(event.target, root)) return
      const command = reviewKeyCommand({
        key: event.key, altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
        isComposing: event.isComposing, textField: isTextField(event.target),
      })
      if (!command) return
      event.preventDefault()
      run(command)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [scrollRoot])

  const sum = totals(stats)
  const viewedCount = files.filter((file) => viewed(file.path)).length
  const selectFileLines = useCallback((path: string, lines: SelectedLineRange | null) => {
    pointer.current = `${path}#${lines ? diffLineAnchor(lines) : ""}`
    onSelectLines(path, lines)
  }, [onSelectLines])
  const { style: preferredStyle, inline: inlineChanges, wrap, expandUnchanged, ignoreWhitespace } = options
  const renderOptions = useMemo(() => ({
    style: preferredStyle, inline: inlineChanges, wrap, expandUnchanged, ignoreWhitespace,
  }), [preferredStyle, inlineChanges, wrap, expandUnchanged, ignoreWhitespace])

  return (
    <ObserveContext.Provider value={observe}>
      <ShownContext.Provider value={registerShown}>
      <VirtualizerContext.Provider value={virtualizer}>
        <div ref={container} className="review"
          aria-keyshortcuts={`${reviewKeyShortcuts.nextChange} ${reviewKeyShortcuts.previousChange} ${reviewKeyShortcuts.nextFile} ${reviewKeyShortcuts.previousFile} ${reviewKeyShortcuts.toggleViewed}${committing ? ` ${reviewKeyShortcuts.toggleStaged}` : ""}${comments?.onComment ? ` ${reviewKeyShortcuts.comment}` : ""}`}>
          <header className="review-header">
            <h1 className="review-title" title={name.title}>{reviewHeading(data, name)}</h1>
            <ReviewMeta compare={compare} data={data} />
            {scope && <ScopeSwitch scope={scope} />}
            <div className="review-totals">
              {list?.kind === "ready" && <span>{list.files.length.toLocaleString()}{list.truncated ? "+" : ""} {list.files.length === 1 ? "file" : "files"}</span>}
              {sum && <span className="review-totals-lines" title={`${sum.additions.toLocaleString()} added, ${sum.deletions.toLocaleString()} deleted lines`}>
                <DiffStatsText {...sum} />
              </span>}
              {committing && files.length > 0 && <span>{committing.staging.count.toLocaleString()} staged</span>}
              {files.length > 0 && <span title={committing ? `${reviewKeysHint}; S stages it` : reviewKeysHint}>{viewedCount.toLocaleString()} of {files.length.toLocaleString()} viewed</span>}
            </div>
          </header>
          {annotation && list?.kind === "ready" && !files.some((file) => file.path === annotation.path) && (
            <div className="review-annotation">{annotation.render(annotation.path ? null : sideLines(null, annotation.side))}</div>
          )}
          {(!list || list.kind === "loading") && <StatusMessage className="review-note">Loading files…</StatusMessage>}
          {list?.kind === "error" && (
            <div className="review-note" role="alert">
              <StatusMessage tone="error">{list.message}</StatusMessage>
              <Button variant="outline" onClick={data?.retry}>Retry</Button>
            </div>
          )}
          {list?.kind === "ready" && list.files.length === 0 && (
            <StatusMessage className="review-note">{compare.kind === "working" ? "No changes since last commit." : "No file changes."}</StatusMessage>
          )}
          {files.length > 0 && <div className="review-files">{files.map((file) => {
            const fileStats = stats?.byPath.get(file.path)
            const feedback = comments?.files?.get(file.path) ?? emptyFeedbackFile
            return (
              <ReviewFile key={file.path} diffs={diffs} project={project} compare={compare} file={file} stats={fileStats}
                version={data?.version ?? ""} uncommitted={marked?.has(file.path) ?? false}
                open={isOpen(file)} viewed={viewedState(file.path, fileStats?.blob ?? "")} options={renderOptions} narrow={narrow} scrollRoot={scrollRoot}
                stage={committing ? committing.staging.stages.get(file.path) ?? "none" : undefined} stageBlocked={committing?.stageBlocked ?? ""} onStage={committing?.stage}
                lines={selection?.path === file.path ? selection.lines : null}
                annotation={annotation?.path === file.path ? annotation : undefined}
                threads={comments?.showResolved ? feedback.all : feedback.open} renderThread={comments?.renderThread}
                composer={comments?.composer?.path === file.path ? comments.composer : undefined}
                outdated={comments?.showResolved ? feedback.outdatedAll : feedback.outdatedOpen}
                onShowOutdated={comments?.onShowOutdated} onComment={comments?.onComment}
                openFileReason={file.status === "deleted" ? "This file was deleted; there's no working copy to open"
                  : treeFiles.has(file.path) ? "" : "This file isn't in the working tree"}
                onOpenChange={setFileOpen} onViewedChange={markViewed} onSelectLines={selectFileLines}
                onStatus={reportStatus} onOpenFile={onOpenFile} />
            )
          })}</div>}
        </div>
      </VirtualizerContext.Provider>
      </ShownContext.Provider>
    </ObserveContext.Provider>
  )
}

// reviewKeysHint names the review keys where the review counts its progress.
const reviewKeysHint = "N and P go to the next and previous change; ] and [ to the next and previous file; V toggles Viewed on the current file"

// reviewHeading is the compare's tab label, as every review titles itself;
// a commit reads its subject.
function reviewHeading(data: CompareData | null, name: CompareName): string {
  if (data?.details.kind === "commit" && data.details.commit) return data.details.commit.subject || shortHash(data.details.commit.hash)
  return name.label
}

// ScopeSwitch chooses between the branch's committed changes, as a pull
// request shows them, and those plus the uncommitted ones (decision 0051).
// With nothing uncommitted, the second choice stays in place, disabled with
// its reason.
function ScopeSwitch({ scope }: { scope: ReviewScope }) {
  const count = `${scope.count.toLocaleString()}${scope.truncated ? "+" : ""}`
  const files = `${count} ${scope.count === 1 ? "file" : "files"}`
  const unavailable = scope.count === 0 && !scope.uncommitted
  return (
    <SegmentedControl size="sm" className="review-scope" aria-label="Changes to include">
      <SegmentedItem pressed={!scope.uncommitted} title="Committed changes only, as a pull request shows them"
        onClick={() => scope.onChange(false)}>Committed</SegmentedItem>
      <SegmentedItem pressed={scope.uncommitted} aria-disabled={unavailable || undefined}
        aria-label={unavailable ? "Include uncommitted changes" : `Include uncommitted changes, ${files}`}
        title={unavailable ? "No uncommitted changes" : `Add the ${files} with uncommitted changes`}
        onClick={() => { if (!unavailable) scope.onChange(true) }}>
        + Uncommitted
        {!unavailable && <span className="review-scope-count">{count}</span>}
      </SegmentedItem>
    </SegmentedControl>
  )
}

function ReviewMeta({ compare, data }: { compare: Compare; data: CompareData | null }): ReactNode {
  const details = data?.details
  if (details?.kind === "commit" && details.commit) {
    const { commit } = details
    return <>
      {commit.body && <p className="review-body">{commit.body}</p>}
      <p className="review-meta">
        <span title={commit.author.email}>{commit.author.name}</span>
        <span aria-hidden="true">·</span>
        <time dateTime={commit.authorTime}>{commitDate(commit.authorTime)}</time>
        <span aria-hidden="true">·</span>
        <code className="commit-compare-hash">{shortHash(commit.hash)}</code>
      </p>
    </>
  }
  if (details?.kind === "branch" && details.base) {
    return (
      <p className="review-meta">
        <span>{details.ahead.toLocaleString()} {details.ahead === 1 ? "commit" : "commits"}{details.head ? ` on ${details.head}` : ""} ahead of {details.base}</span>
        {details.mergeBase && <>
          <span aria-hidden="true">·</span>
          <span>merge-base</span>
          <code className="commit-compare-hash">{shortHash(details.mergeBase)}</code>
        </>}
      </p>
    )
  }
  if (compare.kind === "range") {
    const count = details?.kind === "range" ? details.count : 0
    return (
      <p className="review-meta">
        {count > 0 && <><span>{count.toLocaleString()} {count === 1 ? "commit" : "commits"}</span><span aria-hidden="true">·</span></>}
        <code className="commit-compare-hash">{shortHash(compare.from)}</code>
        <span>through</span>
        <code className="commit-compare-hash">{shortHash(compare.to)}</code>
      </p>
    )
  }
  return null
}

interface ReviewFileProps {
  diffs: ReviewDiffs
  project: string
  compare: Compare
  file: CompareFile
  stats: FileStats | undefined
  version: string
  // uncommitted marks a file with uncommitted edits (decision 0051).
  uncommitted: boolean
  open: boolean
  viewed: ViewedState
  options: RenderOptions
  narrow: boolean
  scrollRoot: RefObject<HTMLElement | null>
  lines: SelectedLineRange | null
  annotation: ReviewAnnotation | undefined
  threads: readonly CodeThread[]
  renderThread: ReviewComments["renderThread"] | undefined
  composer: ReviewZone | undefined
  outdated: number
  onShowOutdated?: ReviewComments["onShowOutdated"]
  // onComment opens the composer; absent without feedback.
  onComment?: ReviewComments["onComment"]
  openFileReason: string
  // stage is what the index holds of the file; undefined outside Uncommitted.
  stage: StageState | undefined
  stageBlocked: string
  onStage?: CommittingState["stage"]
  onOpenChange(path: string, open: boolean): void
  onViewedChange(path: string, viewed: boolean): void
  onSelectLines(path: string, lines: SelectedLineRange | null): void
  onStatus(status: ReviewStatus | null): void
  onOpenFile(path: string): void
}

// ReviewFile is one file's sticky header and collapsible diff.
const ReviewFile = memo(function ReviewFile({
  annotation, compare, composer, diffs, file, lines, narrow, open, openFileReason, options, outdated, project, renderThread, scrollRoot, stage, stageBlocked, stats,
  threads, uncommitted, version, viewed,
  onComment, onOpenChange, onOpenFile, onSelectLines, onShowOutdated, onStage, onStatus, onViewedChange,
}: ReviewFileProps) {
  const threadZones = useMemo(() => threads.length && renderThread ? threads.map(renderThread) : noZones, [renderThread, threads])
  const zones = useMemo(() => composer ? [...threadZones, composer] : threadZones, [composer, threadZones])
  const selectLines = useCallback((lines: SelectedLineRange | null) => onSelectLines(file.path, lines), [file.path, onSelectLines])
  const observe = useContext(ObserveContext)
  const section = useRef<HTMLElement>(null)
  const [near, setNear] = useState(false)
  useLayoutEffect(() => {
    const element = section.current
    return element ? observe(element, setNear) : undefined
  }, [observe])
  const wanted = open && near
  const { diff, retry } = useReviewDiff(diffs, { project, compare, file, version, ignoreWhitespace: options.ignoreWhitespace, wanted })
  const resident = diff.kind !== "loading"

  const rendered = diff.kind === "ready" ? diff.rendered : null
  const style = effectiveDiffStyle(options, narrow)
  const target = rendered && lines ? diffLineTarget(rendered.lineDiff, lines, style) : null
  const oldPath = diff.kind === "ready" && diff.diff.oldPath ? diff.diff.oldPath : file.oldPath ?? file.path
  const reference = target ? lineReference(target.side === "old" ? oldPath : file.path, target.range) : ""
  // The file holding the selection reports it to the status bar.
  const typeLabel = diff.kind === "ready" ? diff.diff.documentType.label : ""
  // Report by value: target is a new object every render, and reporting
  // rerenders this file.
  const selected = lines !== null
  const targetSide = target?.side ?? null
  const targetStart = target?.range.start ?? 0
  const targetEnd = target?.range.end ?? 0
  const position = rendered && lines ? changePosition(rendered.lineDiff, lines, style) : null
  const changeIndex = position?.index ?? 0
  const changeCount = position?.count ?? 0
  useEffect(() => {
    if (!selected) return
    const reported = targetSide ? { side: targetSide, range: { start: targetStart, end: targetEnd } } : null
    const change = changeCount > 0 ? { index: changeIndex, count: changeCount } : null
    onStatus({ path: file.path, target: reported, change, typeLabel })
    return () => onStatus(null)
  }, [changeCount, changeIndex, file.path, onStatus, selected, targetEnd, targetSide, targetStart, typeLabel])

  const commentLines = onComment && target ? () => onComment(file.path, target.side, [target.range.start, target.range.end]) : null
  const commentFile = onComment ? () => {
    if (!open) onOpenChange(file.path, true)
    onComment(file.path, file.status === "deleted" ? "old" : "new", null)
  } : null

  const label = statsLabel(stats)
  const bodyId = `review-${encodeURIComponent(file.path)}`
  return (
    <section ref={section} className="review-file" data-review-path={file.path} aria-label={file.path}>
      <div className="review-file-header">
        {stage && onStage && <Checkbox checked={stageChecked(stage)} label={`Stage ${file.path}`} title={stageTitle(stage)} disabledReason={stageBlocked || undefined}
          aria-keyshortcuts={reviewKeyShortcuts.toggleStaged} onCheckedChange={(on) => onStage([file.path], on)} />}
        <Button variant="plain" size="inline" className="review-file-toggle" aria-expanded={open} aria-controls={bodyId}
          onClick={() => onOpenChange(file.path, !open)}>
          <Chevron />
          <FileIcon path={file.path} />
          <span className="review-file-path" data-status={file.status}>{file.path}</span>
          {file.oldPath && <span className="review-file-from">from {file.oldPath}</span>}
        </Button>
        {label && <span className="review-file-stats"><FileStatsText stats={stats} oldPath={file.oldPath} /></span>}
        {uncommitted && <span className="review-file-uncommitted" role="img" aria-label="Has uncommitted changes" title="Has uncommitted changes" />}
        <span className="commit-file-status" data-status={file.status} title={statusNames[file.status]}>{statusLetters[file.status]}</span>
        {viewed === "changed" && (
          <span className="review-file-changed" title="Changed since viewed: the file changed after it was marked viewed">
            Changed<span className="review-file-changed-rest"> since viewed</span>
          </span>
        )}
        {outdated > 0 && (
          <Button variant="link" size="inline" className="review-file-outdated"
            title={`${outdated.toLocaleString()} ${outdated === 1 ? "thread's" : "threads'"} code is gone: show in Feedback`} onClick={() => onShowOutdated?.(file.path)}>
            {outdated.toLocaleString()} outdated
          </Button>
        )}
        <ToggleButton size="text" className="review-viewed" pressed={viewed === "viewed"} disabled={!stats?.blob}
          aria-keyshortcuts={reviewKeyShortcuts.toggleViewed}
          title={stats?.blob ? "Mark as viewed (V)" : "Waiting for the file's content hash"}
          onPressedChange={(next) => onViewedChange(file.path, next)}>
          {viewed === "viewed" && <CheckIcon aria-hidden="true" />}Viewed
        </ToggleButton>
        {commentFile && <IconButton size="xs" label="Comment on File" icon={<MessageSquarePlusIcon aria-hidden="true" />} onClick={commentFile} />}
        <IconButton size="xs" label="Open File" icon={<FileInputIcon aria-hidden="true" />}
          disabledReason={openFileReason || undefined} onClick={() => onOpenFile(file.path)} />
      </div>
      <div id={bodyId} className="review-file-body" hidden={!open}>
        {open && (resident || near) && <FileBody diff={diff} file={file} compare={compare} rendered={rendered} options={options} narrow={narrow}
          scrollRoot={scrollRoot} lines={lines} reference={reference} annotation={annotation} zones={zones} onComment={commentLines}
          onRetry={retry} onSelectLines={selectLines} />}
      </div>
    </section>
  )
})

interface FileBodyProps {
  diff: ReturnType<typeof useReviewDiff>["diff"]
  file: CompareFile
  compare: Compare
  rendered: RenderedDiff | null
  options: RenderOptions
  narrow: boolean
  scrollRoot: RefObject<HTMLElement | null>
  lines: SelectedLineRange | null
  reference: string
  annotation: ReviewAnnotation | undefined
  zones: readonly ReviewZone[]
  // onComment opens the composer at the selected lines; null without them.
  onComment: (() => void) | null
  onRetry(): void
  onSelectLines(lines: SelectedLineRange | null): void
}

function FileBody(props: FileBodyProps) {
  const { annotation, rendered, zones } = props
  // The annotation and zones follow their lines in the diff; without a line
  // or a shown diff they lead the file.
  const shown = rendered !== null && rendered.lineDiff.hunks.length > 0
  const inDiff = annotation !== undefined && annotation.line > 0 && shown
  const leading = useMemo(() => shown ? zones.filter((zone) => zone.line === 0) : zones, [shown, zones])
  const inline = useMemo(() => shown ? zones.filter((zone) => zone.line > 0) : noZones, [shown, zones])
  return <>
    {annotation && !inDiff && (
      <div className="review-annotation">{annotation.render(sideLines(rendered?.fileDiff ?? null, annotation.side))}</div>
    )}
    {leading.length > 0 && <div className="review-zones">{leading.map((zone) => <Fragment key={zone.key}>{zone.node}</Fragment>)}</div>}
    <FileContent {...props} annotation={inDiff ? annotation : undefined} zones={inline} />
  </>
}

function FileContent({
  annotation, compare, diff, file, rendered, lines, narrow, options, reference, scrollRoot, zones, onComment, onRetry, onSelectLines,
}: FileBodyProps) {
  if (diff.kind === "loading") return <StatusMessage className="review-file-note">Loading diff…</StatusMessage>
  if (diff.kind === "error") {
    return (
      <div className="review-file-note" role="alert">
        <StatusMessage tone="error">{diff.message}</StatusMessage>
        <Button variant="outline" onClick={onRetry}>Retry</Button>
      </div>
    )
  }
  if (diff.kind === "unchanged") {
    return <StatusMessage className="review-file-note">
      No changes to <code>{file.path}</code> {compare.kind === "working" ? "since the last commit" : "in this compare"}.
    </StatusMessage>
  }
  const { content, missingLineDiff } = diff
  return <>
    {content.kind === "binary" && <ImageDiff diff={diff.diff}
      fallback={<Notice tone="warning" layout="bar" role="note">{binaryChangeLabel(content.before, content.after)}</Notice>} />}
    {content.kind === "tooLarge" && <Notice tone="warning" layout="bar" role="note">Large file ({formatBytes(content.size)}): diff is off.</Notice>}
    {content.kind === "text" && missingLineDiff && <Notice tone="error" layout="bar">Couldn't compute this diff.</Notice>}
    {rendered && rendered.lineDiff.hunks.length === 0 && (
      <Notice layout="bar" role="note">{options.ignoreWhitespace ? "No changes apart from whitespace." : "File contents are unchanged."}</Notice>
    )}
    {rendered && rendered.lineDiff.hunks.length > 0 && <DiffView path={file.path} rendered={rendered} narrow={narrow} options={options} scrollRoot={scrollRoot}
      lines={lines} reference={reference} annotation={annotation} zones={zones} onComment={onComment} onSelectLines={onSelectLines} />}
  </>
}

interface DiffViewProps {
  path: string
  rendered: RenderedDiff
  narrow: boolean
  options: RenderOptions
  scrollRoot: RefObject<HTMLElement | null>
  lines: SelectedLineRange | null
  reference: string
  annotation: ReviewAnnotation | undefined
  zones: readonly ReviewZone[]
  onComment: (() => void) | null
  onSelectLines(lines: SelectedLineRange | null): void
}

// lineKey names an annotation slot: one per side and line, whatever it
// holds.
function lineKey(side: SelectionSide, line: number): string {
  return `${side}:${line}`
}

type DiffInstance = VirtualizedFileDiff<undefined, undefined>
type DiffRenderInstance = Parameters<NonNullable<FileDiffOptions<undefined, undefined>["onPostRender"]>>[1]

// DiffView renders only the rows near the pane's viewport.
function DiffView({ annotation, rendered, lines, narrow, options, path, reference, scrollRoot, zones, onComment, onSelectLines }: DiffViewProps) {
  const { resolvedTheme } = useTheme()
  // Pierre hands over its virtualized instance, which places and expands
  // rows; the review reveals and steps through it.
  const register = useContext(ShownContext)
  const host = useRef<HTMLDivElement>(null)
  const [instance, setInstance] = useState<DiffInstance | null>(null)
  const onPostRender = useMemo(() => createReviewRenderHandler<DiffRenderInstance>(
    (next) => setInstance(next instanceof VirtualizedFileDiff ? next : null),
    () => register({ kind: "render", path }),
  ), [path, register])
  useEffect(() => {
    if (!instance) return
    register({ kind: "register", path, view: {
      rendered,
      // The diff's place comes from the DOM: Pierre's own top trails a
      // scroll until its next frame.
      lineBox(side, line) {
        const position = instance.getLinePosition(line, side)
        const root = scrollRoot.current
        const element = host.current
        if (!position || !root || !element) return null
        const top = element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop
        return { top: top + position.top, height: position.height }
      },
      expandTo(side, line) {
        const gap = gapForLine(rendered.lineDiff, side, line)
        if (gap && !instance.isLineRenderable(gap.newLine)) instance.expandHunk(gap.hunkIndex, "up", gap.lines)
      },
      lineShown(line) {
        return instance.isLineRenderable(line)
      },
    } })
    return () => register({ kind: "remove", path })
  }, [instance, path, register, rendered, scrollRoot])
  // Escape clears the selection while focus is in the pane, as in Source. A
  // text field's Escape is its own: a comment's field cancels or blurs, and
  // this listener runs before React's.
  const hasSelection = lines !== null
  useEffect(() => {
    const root = scrollRoot.current
    if (!root || !hasSelection) return
    const clear = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
      event.preventDefault()
      onSelectLines(null)
    }
    root.addEventListener("keydown", clear)
    return () => root.removeEventListener("keydown", clear)
  }, [hasSelection, onSelectLines, scrollRoot])
  // Options stay stable across renders: new ones would close the gaps a
  // reveal opened.
  const select = useRef(onSelectLines)
  useLayoutEffect(() => { select.current = onSelectLines })
  // Pierre reads row metrics once, so a Font Size change remounts the diff.
  const scale = uiScale(useSettings().settings)
  const metrics = useMemo(() => diffMetrics(scale), [scale])
  const inline = lineDiffType(options.inline)
  // Pierre's options follow only the choices it renders: a new object would
  // close opened gaps (Show resolved comments is not one).
  const style = effectiveDiffStyle(options, narrow)
  const { expandUnchanged, wrap } = options
  const diffOptions = useMemo((): FileDiffOptions<undefined, undefined> => ({
    theme,
    themeType: resolvedTheme,
    preferredHighlighter: "highlights",
    diffStyle: style,
    overflow: wrap ? "wrap" : "scroll",
    lineDiffType: inline,
    expandUnchanged,
    disableFileHeader: true,
    unsafeCSS: DIFF_CSS,
    // Line numbers select lines: click, drag, or Shift-click to extend.
    enableLineSelection: true,
    // The gutter utility holds the copy button at the selection's last line.
    enableGutterUtility: true,
    onPostRender,
    // Only pointer gestures end a selection. onLineSelected also echoes
    // selectedLines changes, which would clear a selection moving to
    // another file.
    onLineSelectionEnd(range) {
      // Selection moves focus to the pane so Escape clears it.
      scrollRoot.current?.focus({ preventScroll: true })
      select.current(range)
    },
  }), [expandUnchanged, inline, onPostRender, resolvedTheme, scrollRoot, style, wrap])
  // One annotation per side and line holds the walkthrough's narration and
  // every zone there, so several threads can share a line. Slots change
  // only when lines do; their content follows each render.
  const zonesByLine = useMemo(() => {
    const byLine = new Map<string, ReviewZone[]>()
    for (const zone of zones) {
      const key = lineKey(zone.side, zone.line)
      const here = byLine.get(key)
      if (here) here.push(zone)
      else byLine.set(key, [zone])
    }
    return byLine
  }, [zones])
  const slots = [
    ...(annotation && annotation.line > 0 ? [lineKey(annotation.side, annotation.line)] : []),
    ...zonesByLine.keys(),
  ]
  const slotKey = [...new Set(slots)].join(" ")
  const lineAnnotations = useMemo((): DiffLineAnnotation<undefined>[] => slotKey.split(" ").filter(Boolean).map((key) => {
    const [side, line] = key.split(":")
    return { side: side === "deletions" ? "deletions" : "additions", lineNumber: Number(line) }
  }), [slotKey])
  // A zone's line in a collapsed gap opens the gap, so the zone shows.
  useEffect(() => {
    if (!instance) return
    for (const key of slotKey.split(" ").filter(Boolean)) {
      const [side, line] = key.split(":")
      const gap = gapForLine(rendered.lineDiff, side === "deletions" ? "deletions" : "additions", Number(line))
      if (gap && !instance.isLineRenderable(gap.newLine)) instance.expandHunk(gap.hunkIndex, "up", gap.lines)
    }
  }, [instance, rendered, slotKey])
  return (
    <div ref={host}>
      <FileDiff key={metrics.lineHeight} className="diff-view" fileDiff={rendered.fileDiff} options={diffOptions} metrics={metrics}
        selectedLines={lines} lineAnnotations={lineAnnotations}
        renderAnnotation={(slot) => {
          const key = lineKey(slot.side, slot.lineNumber)
          const narration = annotation && annotation.line > 0 && lineKey(annotation.side, annotation.line) === key
          const here = zonesByLine.get(key)
          return <>
            {narration && <div className="review-annotation">{annotation.render(sideLines(rendered.fileDiff, annotation.side))}</div>}
            {here && <div className="review-zones">{here.map((zone) => <Fragment key={zone.key}>{zone.node}</Fragment>)}</div>}
          </>
        }}
        renderGutterUtility={() => lines && reference
          ? <span className="diff-line-copy">
            {onComment && <DiffLineComment onComment={onComment} />}
            <LineCopyButton reference={reference} />
          </span>
          : null} />
    </div>
  )
}

// DiffLineComment opens the composer from the gutter at the selection's last
// line, beside Copy. Its presses stay out of the gutter, which selects lines.
function DiffLineComment({ onComment }: { onComment(): void }) {
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation()
  return (
    <span className="diff-line-comment" onPointerDown={stop} onMouseDown={stop}>
      <IconButton size="xs" variant="gutter" label="Comment on Lines" title="Comment on lines (C)" aria-keyshortcuts="c"
        icon={<MessageSquarePlusIcon aria-hidden="true" />}
        onClick={(event) => {
          event.stopPropagation()
          onComment()
        }} />
    </span>
  )
}
