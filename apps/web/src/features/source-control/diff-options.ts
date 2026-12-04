import { installStorageKey } from "../../lib/storage-key.ts"

// Diff toolbar options, persisted per browser under zero-diff-options.

export const DIFF_OPTIONS_STORAGE_KEY = installStorageKey("-diff-options")

export type DiffStyle = "split" | "unified"
// InlineChanges is the within-line emphasis of changed lines.
export type InlineChanges = "word" | "char" | "none"

export interface DiffOptions {
  style: DiffStyle
  wrap: boolean
  ignoreWhitespace: boolean
  inline: InlineChanges
  expandUnchanged: boolean
  // showResolved shows closed feedback threads inline (decision 0120).
  showResolved: boolean
}

export const defaultDiffOptions: DiffOptions = {
  style: "split",
  wrap: false,
  ignoreWhitespace: false,
  inline: "word",
  expandUnchanged: false,
  showResolved: true,
}

export const inlineChoices: ReadonlyArray<{ value: InlineChanges; label: string }> = [
  { value: "word", label: "Word" },
  { value: "char", label: "Character" },
  { value: "none", label: "Off" },
]

function isInlineChanges(value: unknown): value is InlineChanges {
  return value === "word" || value === "char" || value === "none"
}

// parseDiffOptions keeps every valid stored option and defaults the rest.
export function parseDiffOptions(value: unknown): DiffOptions {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return defaultDiffOptions
  const stored: Partial<Record<keyof DiffOptions, unknown>> = value
  return {
    style: stored.style === "split" || stored.style === "unified" ? stored.style : defaultDiffOptions.style,
    wrap: typeof stored.wrap === "boolean" ? stored.wrap : defaultDiffOptions.wrap,
    ignoreWhitespace: typeof stored.ignoreWhitespace === "boolean" ? stored.ignoreWhitespace : defaultDiffOptions.ignoreWhitespace,
    inline: isInlineChanges(stored.inline) ? stored.inline : defaultDiffOptions.inline,
    expandUnchanged: typeof stored.expandUnchanged === "boolean" ? stored.expandUnchanged : defaultDiffOptions.expandUnchanged,
    showResolved: typeof stored.showResolved === "boolean" ? stored.showResolved : defaultDiffOptions.showResolved,
  }
}

// diffOptionsModified is whether a View options choice differs from its
// default; the layout has its own control.
export function diffOptionsModified(options: DiffOptions): boolean {
  return options.wrap !== defaultDiffOptions.wrap || options.ignoreWhitespace !== defaultDiffOptions.ignoreWhitespace
    || options.inline !== defaultDiffOptions.inline || options.expandUnchanged !== defaultDiffOptions.expandUnchanged
    || options.showResolved !== defaultDiffOptions.showResolved
}

// splitMinimumWidth is the diff area's width, in rem, below which Split has
// no room.
export const splitMinimumWidth = 48

// effectiveDiffStyle forces Unified where Split has no room.
export function effectiveDiffStyle(options: Pick<DiffOptions, "style">, narrow: boolean): DiffStyle {
  return narrow ? "unified" : options.style
}

// stepDiffOptions are the options a walkthrough's diff step shows with
// (decision 0135): Unified, so the step's lines and marker span the pane,
// unless the reader chose a style during this walkthrough (override). The
// saved options are left as they are.
export function stepDiffOptions(saved: DiffOptions, override: DiffStyle | null, active: boolean): DiffOptions {
  if (!active) return saved
  const style = override ?? "unified"
  return style === saved.style ? saved : { ...saved, style }
}

export function readDiffOptions(): DiffOptions {
  try {
    const raw = window.localStorage.getItem(DIFF_OPTIONS_STORAGE_KEY)
    return raw ? parseDiffOptions(JSON.parse(raw)) : defaultDiffOptions
  } catch {
    return defaultDiffOptions
  }
}

export function storeDiffOptions(options: DiffOptions): void {
  try {
    window.localStorage.setItem(DIFF_OPTIONS_STORAGE_KEY, JSON.stringify(options))
  } catch {
    // Options still apply for the session when storage is unavailable.
  }
}
