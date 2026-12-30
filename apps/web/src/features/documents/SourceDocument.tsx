import { MessageSquarePlusIcon } from "lucide-react"
import { Fragment, memo, useCallback, useMemo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react"

import { ChangeMark } from "../../components/ui/change-mark.tsx"
import { CopyButton } from "../../components/ui/copy-button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import type { ColumnRange, NavigationKind } from "../navigation/code-navigation.ts"
import { clampLineRange, lineReference, spanLines, splitSourceLines, startLineSelection, type LineRange } from "../../lib/line-selection.ts"
import { showLink, targetAt, wordRange, type SourceTarget } from "../navigation/source-position.ts"
import { useHighlightedLines } from "../../highlighting/use-highlighted-lines.ts"
import { useSourceFind } from "../find/use-source-find.ts"
import { isSelectAll, isTextField, selectSpan, spansAll } from "../../lib/select-all.ts"
import { markerLabel, markerRows, type ChangeMarker, type RowMarkers } from "../source-control/change-markers.ts"
import { wrappedBlamePlace } from "./wrapped-blame.ts"

// LineSelection connects gutter selection to its owner (the URL fragment).
export interface LineSelection {
  path: string
  range: LineRange | null
  onChange(range: LineRange | null): void
}

// SourceNavigation connects names in code to go to definition and find
// references. A plain click remembers the name for F12 and the command
// palette; Ctrl/Cmd+click goes to its definition.
export interface SourceNavigation {
  onPoint(target: SourceTarget): void
  // onNavigate runs from target, or from the remembered name when null.
  onNavigate(kind: NavigationKind, target: SourceTarget | null): void
}

// SourceAnnotation is a full-width zone inserted after a line, or before the
// first when line is 0, e.g. a walkthrough step's narration. render reads the
// source's lines by number; views without them pass null and show the zone
// at their top. focus dims the lines outside it (decision 0113).
export interface SourceAnnotation {
  line: number
  focus?: LineRange | null
  render(lineAt: ((line: number) => string | undefined) | null): ReactNode
}

// SourceZone is a full-width zone after line, or before the first when line
// is 0 or past the last, e.g. a feedback thread (decision 0120).
export interface SourceZone {
  key: string
  line: number
  node: ReactNode
}

// SourceComments places feedback zones and starts a comment on the selected
// lines: the gutter's Comment button, or C outside text fields. A view only
// server takes no comments and leaves onComment out.
export interface SourceComments {
  zones: readonly SourceZone[]
  onComment?: (range: LineRange) => void
}

// SourceChanges marks where the file differs from HEAD in the gutter
// (decision 0115); onOpen opens a marker's change in its review.
export interface SourceChanges {
  markers: readonly ChangeMarker[]
  onOpen(marker: ChangeMarker): void
}

// SourceBlame shows who last changed the active line, after its text
// (decision 0139). onActiveLine reports the active line: a clicked row, a
// pressed line number, or a loaded line anchor's first line. render draws the
// active line's blame, null for none.
export interface SourceBlame {
  onActiveLine(line: number): void
  render(line: number): ReactNode
}

// LineDrag previews a gutter selection until pointer release commits it.
interface LineDrag {
  anchor: number
  range: LineRange
  active: boolean
}

function rangeKey(range: LineRange | null): string {
  return range ? `${range.start}-${range.end}` : ""
}

interface SourceDocumentProps {
  source: string
  // language is the server's Highlights language; null shows plain text.
  language: string | null
  label: string
  selection?: LineSelection
  navigation?: SourceNavigation
  annotation?: SourceAnnotation
  changes?: SourceChanges
  comments?: SourceComments
  blame?: SourceBlame
  // findable offers the lines to find in file (decision 0172).
  findable?: boolean
  wordWrap?: boolean
}

// LineCopyButton copies a line reference from the gutter. Its presses stay
// out of the gutter, which selects lines.
export function LineCopyButton({ reference }: { reference: string }) {
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation()
  return (
    <span className="source-line-copy" onPointerDown={stop} onMouseDown={stop} onClick={stop}>
      <CopyButton text={reference} label={`Copy ${reference}`} variant="gutter" className="source-line-copy-button" />
    </span>
  )
}

// LineCommentButton starts a comment on the selected lines from the gutter,
// beside Copy. Its presses stay out of the gutter, which selects lines.
function LineCommentButton({ onComment }: { onComment(): void }) {
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation()
  return (
    <span className="source-line-comment" onPointerDown={stop} onMouseDown={stop}>
      <IconButton size="xs" variant="gutter" label="Comment on Lines" title="Comment on lines (C)" aria-keyshortcuts="c"
        icon={<MessageSquarePlusIcon aria-hidden="true" />}
        onClick={(event) => {
          event.stopPropagation()
          onComment()
        }} />
    </span>
  )
}

// LineBlame holds the active line's blame after its text, outside native
// text selection and copies. Its presses stay out of the row and the code,
// which would set the active line and point at a name. A wrapped line places
// it after its last visual line's text, out of the flow (decision 0201).
function LineBlame({ wrapped, children }: { wrapped: boolean; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null)
  // Every render: the row's text may have changed; a resize rewraps it.
  useLayoutEffect(() => {
    const blame = ref.current
    const row = blame?.parentElement
    const content = row?.querySelector(":scope > .source-document-line-content")
    if (!wrapped || !blame || !row || !content) return
    const place = () => {
      const text = document.createRange()
      text.selectNodeContents(content)
      const boxes = text.getClientRects()
      const style = getComputedStyle(content)
      const { left, top, room } = wrappedBlamePlace({
        row: row.getBoundingClientRect(),
        content: content.getBoundingClientRect(),
        lastLine: boxes.item(boxes.length - 1),
        lineEnd: parseFloat(style.paddingRight) || 0,
        lineHeight: parseFloat(style.lineHeight) || 0,
      })
      blame.style.setProperty("--blame-x", `${left}px`)
      blame.style.setProperty("--blame-y", `${top}px`)
      blame.style.setProperty("--blame-room", `${room}px`)
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(row)
    return () => observer.disconnect()
  })
  const stop = (event: { stopPropagation(): void }) => event.stopPropagation()
  return <span ref={ref} className="source-line-blame" onPointerDown={stop} onMouseDown={stop} onClick={stop}>{children}</span>
}

// lineSpan is the first and last lines' code, without gutters, blame, or
// zones; Select All spans it and its copy is the source (decision 0174).
function lineSpan(root: Element): [Element, Element] | null {
  const contents = root.querySelectorAll(":scope > code > .source-document-line > .source-document-line-content")
  const first = contents.item(0)
  const last = contents.item(contents.length - 1)
  return contents.length > 0 ? [first, last] : null
}

// zoneLine is the line a zone follows: 0, the top, when it is past the last.
function zoneLine(line: number, count: number): number {
  return line <= count ? line : 0
}

function modified(event: { metaKey: boolean; ctrlKey: boolean }): boolean {
  return event.metaKey || event.ctrlKey
}

// Keep text nodes stable during hover and selection updates. Reassigning
// highlighted HTML clears the browser's native text selection.
const SourceLineContent = memo(function SourceLineContent({ line, highlighted }: { line: string; highlighted: string | undefined }) {
  return highlighted !== undefined
    ? <span className="source-document-line-content" dangerouslySetInnerHTML={{ __html: highlighted }} />
    : <span className="source-document-line-content">{line}</span>
})

interface SourceRowProps {
  number: number
  line: string
  highlighted: string | undefined
  gutterWidth: string
  active: boolean
  selected: boolean
  unfocused: boolean
  copyReference?: string
  onComment?: () => void
  bar?: RowMarkers["bar"]
  wedge?: RowMarkers["wedge"]
  onOpenMarker?: SourceChanges["onOpen"]
  blame: ReactNode
  // blameWrapped is the blamed line wrapping: its blame leaves the flow.
  blameWrapped: boolean
}

const SourceRow = memo(function SourceRow({
  number, line, highlighted, gutterWidth, active, selected, unfocused, copyReference, onComment, bar, wedge, onOpenMarker, blame,
  blameWrapped,
}: SourceRowProps) {
  return (
    <span
      className={`source-document-line${active ? " active" : ""}${selected ? " selected" : ""}${unfocused ? " unfocused" : ""}${blame ? " blamed" : ""}`}
      data-line={number}
    >
      <span className="source-document-line-number" style={{ width: gutterWidth }}>
        <span aria-hidden="true">{number}</span>
        {copyReference && <LineCopyButton reference={copyReference} />}
        {bar && onOpenMarker && (
          <ChangeMark kind={bar.marker.kind} label={markerLabel(bar.marker)} named={bar.first}
            onActivate={() => onOpenMarker(bar.marker)} />
        )}
        {wedge && onOpenMarker && (
          <ChangeMark kind="deleted" edge={wedge.edge} label={markerLabel(wedge.marker)}
            onActivate={() => onOpenMarker(wedge.marker)} />
        )}
        {/* After the change marks: on the selection's first line it covers them. */}
        {onComment && <LineCommentButton onComment={onComment} />}
      </span>
      <SourceLineContent line={line} highlighted={highlighted} />
      {blame && <LineBlame wrapped={blameWrapped}>{blame}</LineBlame>}
    </span>
  )
})

interface SourceRowsProps {
  lines: readonly string[]
  highlightedLines: readonly string[]
  gutterWidth: string
  activeLine: number | null
  shown: LineRange | null
  focus: LineRange | null
  controlsLine: number | undefined
  copyReference: string | undefined
  onComment: (() => void) | undefined
  marks: ReadonlyMap<number, RowMarkers>
  onOpenMarker: SourceChanges["onOpen"] | undefined
  activeBlame: ReactNode
  wordWrap: boolean
  zonesAt: ReadonlyMap<number, ReactNode>
}

// Hover updates the document's link highlight without visiting the rows.
// On selection changes, stable row props keep the unaffected gutters and text.
const SourceRows = memo(function SourceRows({
  lines, highlightedLines, gutterWidth, activeLine, shown, focus, controlsLine, copyReference, onComment,
  marks, onOpenMarker, activeBlame, wordWrap, zonesAt,
}: SourceRowsProps) {
  return lines.map((line, index) => {
    const number = index + 1
    const active = number === activeLine
    const controls = number === controlsLine
    const mark = marks.get(number)
    return (
      <Fragment key={number}>
        <SourceRow number={number} line={line} highlighted={highlightedLines[index]} gutterWidth={gutterWidth}
          active={active} selected={shown !== null && number >= shown.start && number <= shown.end}
          unfocused={focus !== null && (number < focus.start || number > focus.end)}
          copyReference={controls ? copyReference : undefined} onComment={controls ? onComment : undefined}
          bar={mark?.bar} wedge={mark?.wedge} onOpenMarker={mark ? onOpenMarker : undefined}
          blame={active ? activeBlame : null} blameWrapped={active && wordWrap} />
        {zonesAt.get(number)}
      </Fragment>
    )
  })
})

function lineFromRow(row: Element | null | undefined, root: Element): number | null {
  if (row?.parentElement !== root) return null
  const line = Number(row.getAttribute("data-line"))
  return Number.isInteger(line) && line > 0 ? line : null
}

function gutterLine(event: MouseEvent | PointerEvent): number | null {
  const gutter = event.target instanceof Element ? event.target.closest(".source-document-line-number") : null
  return lineFromRow(gutter?.parentElement, event.currentTarget)
}

export function SourceDocument({ source, language, label, selection, navigation, annotation, changes, comments, blame, findable = false, wordWrap = false }: SourceDocumentProps) {
  const lines = useMemo(() => splitSourceLines(source), [source])
  // Rows show plain text until highlighting arrives.
  const highlightedLines = useHighlightedLines(source, language)
  const selectionAnchor = useRef<number | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const gutterWidth = `calc(${String(lines.length).length}ch + 36px)`
  const lineCount = lines.length
  const requestedRange = selection?.range ?? null
  const range = useMemo(() => clampLineRange(requestedRange, lineCount), [lineCount, requestedRange])
  const [drag, setDrag] = useState<LineDrag | null>(null)
  // The active line is the last row clicked or line number pressed, or a
  // loaded anchor's first line; ownRange is the selection this gutter last
  // made, whose anchor keeps the pressed line active.
  const [activeLine, setActiveLine] = useState<number | null>(range?.start ?? null)
  const [ownRange, setOwnRange] = useState("")
  // A committed drag shows until the URL catches up, then the URL rules again.
  const [seenRange, setSeenRange] = useState(rangeKey(range))
  if (seenRange !== rangeKey(range)) {
    setSeenRange(rangeKey(range))
    if (drag && !drag.active) setDrag(null)
    if (range && rangeKey(range) !== ownRange) setActiveLine(range.start)
  }
  const shown = drag?.range ?? range
  useSourceFind(findable, container, lines, selection ? range : undefined)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const markers = changes?.markers
  const marks = useMemo(() => markerRows(markers ?? [], lineCount), [lineCount, markers])
  const [linked, setLinked] = useState<{ line: number; word: ColumnRange } | null>(null)
  const navigationEnabled = navigation !== undefined

  // link marks the name under the pointer while Ctrl/Cmd is held.
  const link = useCallback((active: boolean) => {
    const root = container.current
    const target = active && root && pointer.current ? targetAt(root, pointer.current.x, pointer.current.y) : null
    const word = target?.word ?? null
    setLinked((current) => {
      if (!target || !word) return null
      return current?.line === target.position.line && current.word.start === word.start ? current : { line: target.position.line, word }
    })
  }, [])

  // A text reread or highlighting may replace the word's text nodes.
  useLayoutEffect(() => {
    const root = container.current
    showLink(root && navigationEnabled && linked ? wordRange(root, linked.line, linked.word) : null)
  }, [highlightedLines, linked, navigationEnabled, source])

  useEffect(() => {
    if (!navigationEnabled) {
      link(false)
      return
    }
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Meta" || event.key === "Control") link(event.type === "keydown")
    }
    const clear = () => link(false)
    window.addEventListener("keydown", key)
    window.addEventListener("keyup", key)
    window.addEventListener("blur", clear)
    return () => {
      window.removeEventListener("keydown", key)
      window.removeEventListener("keyup", key)
      window.removeEventListener("blur", clear)
      showLink(null)
    }
  }, [link, navigationEnabled])

  useEffect(() => {
    if (!drag?.active || !selection) return
    const finish = () => {
      if (rangeKey(drag.range) === rangeKey(range)) {
        setDrag(null)
        return
      }
      setDrag({ ...drag, active: false })
      setOwnRange(rangeKey(drag.range))
      selection.onChange(drag.range)
    }
    const cancel = () => setDrag(null)
    window.addEventListener("pointerup", finish)
    window.addEventListener("pointercancel", cancel)
    return () => {
      window.removeEventListener("pointerup", finish)
      window.removeEventListener("pointercancel", cancel)
    }
  }, [drag, range, selection])

  // C comments on the selection while focus is in the document or nowhere.
  const comment = comments?.onComment
  const commentOnRange = useCallback(() => {
    if (comment && range) comment(range)
  }, [comment, range])
  useEffect(() => {
    if (!comment || !range) return
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "c" || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isTextField(event.target)) return
      const root = container.current
      if (event.target !== document.body && !(event.target instanceof Node && root?.contains(event.target))) return
      event.preventDefault()
      commentOnRange()
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [comment, commentOnRange, range])

  // The active line's blame loads once a line is active.
  const reportActive = blame?.onActiveLine
  useEffect(() => {
    if (activeLine !== null) reportActive?.(activeLine)
  }, [activeLine, reportActive])
  const renderBlame = blame?.render
  const activeBlame = useMemo(() => activeLine === null ? null : renderBlame?.(activeLine), [activeLine, renderBlame])

  function pressGutter(event: PointerEvent) {
    if (!selection || event.button !== 0) return
    const lineNumber = gutterLine(event)
    if (lineNumber === null) return
    container.current?.focus({ preventScroll: true })
    setActiveLine(lineNumber)
    const next = startLineSelection(range, selectionAnchor.current, lineNumber, event.shiftKey)
    selectionAnchor.current = next.anchor
    // Touch keeps scrolling the page; it selects on tap without dragging.
    if (event.pointerType === "touch") {
      setOwnRange(rangeKey(next.range))
      selection.onChange(next.range)
    } else setDrag({ ...next, active: true })
  }

  function dragOver(event: PointerEvent) {
    if (!drag?.active) return
    const row = event.target instanceof Element ? event.target.closest("[data-line]") : null
    const line = Number(row?.getAttribute("data-line"))
    if (!Number.isInteger(line) || line < 1) return
    const next = spanLines(drag.anchor, line)
    if (rangeKey(next) !== rangeKey(drag.range)) setDrag({ ...drag, range: next })
  }

  function clickCode(event: MouseEvent) {
    const row = event.target instanceof Element ? event.target.closest(".source-document-line") : null
    const line = lineFromRow(row, event.currentTarget)
    if (line !== null) setActiveLine(line)
    const root = container.current
    if (!navigation || !root || event.button !== 0) return
    const target = targetAt(root, event.clientX, event.clientY)
    if (!target) return
    if (modified(event)) {
      event.preventDefault()
      link(false)
      navigation.onNavigate("definition", target)
    } else {
      navigation.onPoint(target)
    }
  }

  // Zones sit after their line, or at the top past the last line.
  const annotationLine = annotation ? zoneLine(annotation.line, lineCount) : -1
  const focus = annotationLine > 0 ? annotation?.focus ?? null : null
  const renderAnnotation = annotation?.render
  const narration = useMemo(() => renderAnnotation?.((line) => lines[line - 1]), [lines, renderAnnotation])
  const commentZones = comments?.zones
  const zonesAt = useMemo(() => {
    const byLine = new Map<number, SourceZone[]>()
    for (const zone of commentZones ?? []) {
      const line = zoneLine(zone.line, lineCount)
      const entries = byLine.get(line)
      if (entries) entries.push(zone)
      else byLine.set(line, [zone])
    }
    if (narration && !byLine.has(annotationLine)) byLine.set(annotationLine, [])
    const nodes = new Map<number, ReactNode>()
    for (const [line, entries] of byLine) {
      nodes.set(line, <span className="source-annotation">
        {line === annotationLine ? narration : null}
        {entries.map((entry) => <Fragment key={entry.key}>{entry.node}</Fragment>)}
      </span>)
    }
    return nodes
  }, [annotationLine, commentZones, lineCount, narration])
  const controlsLine = drag?.active ? undefined : shown?.start
  const copyReference = selection && shown && controlsLine !== undefined ? lineReference(selection.path, shown) : undefined

  return (
    <div
      ref={container}
      className={`source-document${wordWrap ? " wrap-lines" : ""}${drag?.active ? " selecting-lines" : ""}${navigationEnabled && linked ? " navigation-linking" : ""}`}
      role="textbox"
      aria-label={label}
      aria-multiline="true"
      aria-readonly="true"
      tabIndex={0}
      aria-keyshortcuts={comment && range ? "c" : undefined}
      onKeyDown={(event) => {
        // A zone's text field keeps its own keys, as does a card portaled
        // out of the document, such as the blame card.
        if (isTextField(event.target) || !(event.target instanceof Node && event.currentTarget.contains(event.target))) return
        if (isSelectAll(event)) {
          event.preventDefault()
          const span = lineSpan(event.currentTarget)
          if (span) selectSpan(span[0], span[1])
          return
        }
        if (navigation && event.key === "F12" && !event.altKey && !modified(event)) {
          event.preventDefault()
          navigation.onNavigate(event.shiftKey ? "references" : "definition", null)
          return
        }
        if (event.key !== "Escape" || !range || !selection) return
        event.preventDefault()
        selectionAnchor.current = null
        selection.onChange(null)
      }}
      onCopy={(event) => {
        // Copying every line copies the source as it is, without zones.
        if (isTextField(event.target)) return
        const span = lineSpan(event.currentTarget)
        if (!span || !spansAll(window.getSelection(), span[0], span[1])) return
        event.preventDefault()
        event.clipboardData.setData("text/plain", source)
      }}
    >
      <code
        onMouseDown={(event) => {
          // Gutter presses select lines; focus moves explicitly.
          if (selection && gutterLine(event) !== null) event.preventDefault()
        }}
        onPointerDown={pressGutter}
        onPointerOver={dragOver}
        onClick={clickCode}
        onPointerMove={navigation ? (event) => {
          pointer.current = { x: event.clientX, y: event.clientY }
          link(modified(event))
        } : undefined}
        onPointerLeave={navigation ? () => {
          pointer.current = null
          link(false)
        } : undefined}
      >
        {zonesAt.get(0)}
        <SourceRows lines={lines} highlightedLines={highlightedLines} gutterWidth={gutterWidth} activeLine={activeLine}
          shown={shown} focus={focus} controlsLine={controlsLine} copyReference={copyReference}
          onComment={comment && range ? commentOnRange : undefined} marks={marks} onOpenMarker={changes?.onOpen}
          activeBlame={activeBlame} wordWrap={wordWrap} zonesAt={zonesAt} />
      </code>
    </div>
  )
}
