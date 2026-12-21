import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertTab } from "@codemirror/commands"
import { indentUnit } from "@codemirror/language"
import { Compartment, EditorSelection, EditorState, RangeSetBuilder, StateEffect, StateField, type Extension, type Text } from "@codemirror/state"
import {
  Decoration, drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, ViewPlugin,
  type Command, type DecorationSet, type ViewUpdate,
} from "@codemirror/view"
import { useEffect, useLayoutEffect, useRef } from "react"

import { highlightEditorText } from "../../highlighting/use-highlighted-lines.ts"
import { indentUnitOf, lineSeparator, withLineSeparator } from "./edit-model.ts"
import { syntaxRanges, type BufferLine } from "./editor-syntax.ts"

// TextEditor is Edit mode's editor (decision 0196): CodeMirror 6 in its own
// chunk, so reading never loads it. Code colors come from Source's
// highlighter, rerun after typing pauses, as decorations with Source's
// `hl-*` classes. Each buffer's state outlives the view, so switching tabs
// keeps its text, selection, and undo history.

interface Handlers {
  onDirty(dirty: boolean): void
}

interface Buffer {
  state: EditorState
  generation: number
  disk: string
  // base is disk as the buffer splits it, which a clean buffer equals.
  base: Text
  dirty: boolean
  handlers: Handlers
}

const buffers = new Map<string, Buffer>()

// editorText is a buffer's text with its file's line endings, for a save or
// a compare; null when no editor holds it.
export function editorText(key: string): string | null {
  return buffers.get(key)?.state.sliceDoc() ?? null
}

// forgetEditor drops a buffer's state once its session ends.
export function forgetEditor(key: string): void {
  buffers.delete(key)
}

// Typing pauses this long before the text highlights again; the previous
// colors follow the edits meanwhile.
const highlightDelay = 200

const setSyntax = StateEffect.define<DecorationSet>()
const marks = new Map<string, Decoration>()

function mark(className: string): Decoration {
  let decoration = marks.get(className)
  if (!decoration) {
    decoration = Decoration.mark({ class: className })
    marks.set(className, decoration)
  }
  return decoration
}

const syntaxField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    let next = value.map(transaction.changes)
    for (const effect of transaction.effects) if (effect.is(setSyntax)) next = effect.value
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

function bufferLines(doc: Text): BufferLine[] {
  const lines: BufferLine[] = []
  for (let number = 1; number <= doc.lines; number++) {
    const line = doc.line(number)
    lines.push({ from: line.from, length: line.length })
  }
  return lines
}

// syntax highlights the text in language once typing pauses, on Source's
// highlighter: the main thread for small text, its worker for large.
function syntax(language: string | null): Extension {
  if (language === null) return []
  return ViewPlugin.fromClass(class {
    timer = 0
    controller: AbortController | null = null

    constructor(view: EditorView) {
      this.schedule(view, 0)
    }

    update(update: ViewUpdate) {
      if (update.docChanged) this.schedule(update.view, highlightDelay)
    }

    schedule(view: EditorView, delay: number) {
      window.clearTimeout(this.timer)
      this.controller?.abort()
      this.timer = window.setTimeout(() => this.run(view), delay)
    }

    run(view: EditorView) {
      const doc = view.state.doc
      const controller = new AbortController()
      this.controller = controller
      void highlightEditorText(doc.toString(), language, controller.signal).then((rows) => {
        if (controller.signal.aborted || view.state.doc !== doc) return
        const builder = new RangeSetBuilder<Decoration>()
        for (const range of rows ? syntaxRanges(bufferLines(doc), rows) : []) builder.add(range.from, range.to, mark(range.className))
        view.dispatch({ effects: setSyntax.of(builder.finish()) })
      })
    }

    destroy() {
      window.clearTimeout(this.timer)
      this.controller?.abort()
    }
  })
}

// Colors, type, and gutters come from zero's tokens, as Source's do.
const theme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--color-text-primary)",
    backgroundColor: "var(--color-surface)",
    fontSize: "var(--text-source)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-mono)",
    lineHeight: "var(--source-line-height)",
    // No "calt": the editor shows the characters typed, as Source does.
    fontFeatureSettings: "\"zero\" 1, \"cv02\" 1, \"cv08\" 1, \"ss01\" 1",
  },
  ".cm-content": { padding: "var(--source-padding-block) 0", caretColor: "var(--color-text-primary)" },
  ".cm-line": { padding: "0 var(--source-line-end) 0 0" },
  ".cm-gutters": { color: "var(--color-text-muted)", backgroundColor: "var(--color-surface)", border: "none" },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 var(--source-gutter-end) 0 var(--source-gutter-start)",
    fontVariantNumeric: "tabular-nums",
  },
  ".cm-activeLine": { backgroundColor: "var(--color-surface-recessed)" },
  ".cm-activeLineGutter": { color: "var(--color-text-primary)", backgroundColor: "var(--color-surface-recessed)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--color-text-primary)" },
  ".cm-selectionBackground": { backgroundColor: "var(--color-accent-subtle)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--color-accent-subtle)" },
  ".cm-specialChar": { color: "var(--color-destructive)" },
})

// indent is Tab: the file's indent at each cursor, else the selected lines
// indent. Ctrl-M (Shift-Alt-M on macOS) lets Tab move focus instead.
const indent: Command = (view) => {
  const { state } = view
  if (!state.selection.ranges.every((range) => range.empty)) return indentMore(view)
  if (state.readOnly) return false
  view.dispatch(state.replaceSelection(state.facet(indentUnit)), { scrollIntoView: true, userEvent: "input" })
  return true
}

function tabCommand(unit: string): Command {
  return unit === "\t" ? insertTab : indent
}

interface BufferOptions {
  disk: string
  generation: number
  language: string | null
  wordWrap: boolean
  label: string
}

const wrapping = new Compartment()
const highlighting = new Compartment()
const labelling = new Compartment()

function contentLabel(label: string): Extension {
  return EditorView.contentAttributes.of({ "aria-label": label })
}

// Each state remembers its buffer's key, so the shared update listener
// finds the buffer it belongs to.
const keyField = StateField.define<string>({ create: () => "", update: (value) => value })

function createBuffer(key: string, options: BufferOptions): Buffer {
  const separator = lineSeparator(options.disk)
  const unit = indentUnitOf(options.disk)
  const state = EditorState.create({
    doc: options.disk,
    extensions: [
      keyField.init(() => key),
      // Lines split and join on the file's own ending, so an untouched
      // buffer saves byte for byte; pasted text takes that ending.
      EditorState.lineSeparator.of(separator),
      EditorView.clipboardInputFilter.of((text) => withLineSeparator(text, separator)),
      EditorState.tabSize.of(4),
      indentUnit.of(unit),
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      highlightActiveLine(),
      keymap.of([{ key: "Tab", run: tabCommand(unit), shift: indentLess }, ...defaultKeymap, ...historyKeymap]),
      syntaxField,
      highlighting.of(syntax(options.language)),
      wrapping.of(options.wordWrap ? EditorView.lineWrapping : []),
      labelling.of(contentLabel(options.label)),
      theme,
      EditorView.updateListener.of((update) => {
        const buffer = buffers.get(update.state.field(keyField))
        if (!buffer) return
        buffer.state = update.state
        if (update.docChanged) report(buffer)
      }),
    ],
  })
  return { state, generation: options.generation, disk: options.disk, base: state.doc, dirty: false, handlers: { onDirty: () => {} } }
}

function report(buffer: Buffer) {
  const dirty = !buffer.state.doc.eq(buffer.base)
  if (dirty === buffer.dirty) return
  buffer.dirty = dirty
  buffer.handlers.onDirty(dirty)
}

interface TextEditorProps {
  // editKey keys the buffer (edit-model's editKey).
  editKey: string
  // disk is the text the buffer started from; generation counts its loads.
  disk: string
  generation: number
  language: string | null
  label: string
  wordWrap: boolean
  // focus asks for the keyboard: each new value focuses the editor, at
  // line when given.
  focus: { id: number; line: number | null }
  onDirty(dirty: boolean): void
}

export function TextEditor({ editKey, disk, generation, language, label, wordWrap, focus, onDirty }: TextEditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView | null>(null)
  const handlers = useRef<Handlers>({ onDirty })
  useLayoutEffect(() => { handlers.current.onDirty = onDirty })
  const options = useRef({ disk, language, wordWrap, label })
  useLayoutEffect(() => { options.current = { disk, language, wordWrap, label } })

  // A buffer starts from disk, and starts again on each new generation.
  useLayoutEffect(() => {
    const parent = host.current
    if (!parent) return
    let buffer = buffers.get(editKey)
    if (!buffer || buffer.generation !== generation) {
      buffer = createBuffer(editKey, { ...options.current, generation })
      buffers.set(editKey, buffer)
    }
    // The buffer reports to the view that shows it.
    buffer.handlers = { onDirty: (dirty) => handlers.current.onDirty(dirty) }
    const shown = new EditorView({ state: buffer.state, parent })
    view.current = shown
    return () => {
      const kept = buffers.get(editKey)
      if (kept) kept.state = shown.state
      shown.destroy()
      view.current = null
    }
  }, [editKey, generation])

  // A save moves the buffer's base: it is clean only where it matches.
  useEffect(() => {
    const buffer = buffers.get(editKey)
    if (!buffer || buffer.disk === disk) return
    buffer.disk = disk
    buffer.base = buffer.state.toText(disk)
    report(buffer)
  }, [disk, editKey, generation])

  useEffect(() => {
    view.current?.dispatch({ effects: [
      wrapping.reconfigure(wordWrap ? EditorView.lineWrapping : []),
      highlighting.reconfigure(syntax(language)),
      labelling.reconfigure(contentLabel(label)),
    ] })
  }, [editKey, generation, label, language, wordWrap])

  useEffect(() => {
    const shown = view.current
    if (!shown || focus.id === 0) return
    const { doc } = shown.state
    if (focus.line !== null) {
      const line = doc.line(Math.min(Math.max(focus.line, 1), doc.lines))
      shown.dispatch({ selection: EditorSelection.cursor(line.from), effects: EditorView.scrollIntoView(line.from, { y: "center" }) })
    }
    shown.focus()
  }, [focus, editKey, generation])

  return <div ref={host} className="text-editor" />
}
