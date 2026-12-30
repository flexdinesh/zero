import type { ThemedToken } from "@pierre/highlights"

import type { HighlightsModule } from "./highlights-loader.ts"
import { splitSourceLines } from "../lib/line-selection.ts"
import { SYNTAX_THEME } from "./syntax-theme.ts"

// Lines this long or longer render as one unstyled run, as in diffs, so a
// minified line never builds thousands of spans.
export const TOKENIZE_MAX_LINE_LENGTH = 1000

// Languages that mean "no highlighting"; they skip tokenizing.
const plainLanguages: ReadonlySet<string> = new Set(["", "text", "plain", "plaintext", "txt"])

export function isPlainLanguage(language: string): boolean {
  return plainLanguages.has(language.toLowerCase())
}

// Token colors are `var(--color-syntax-<role>, ...)` from SYNTAX_THEME. Each
// role renders as an `hl-<role>` class, which is shorter than an inline style
// and keeps file text out of attributes. Unknown roles render unstyled.
const roles: ReadonlySet<string> = new Set([
  "comment", "keyword", "type", "function", "variable", "string", "number", "operator", "inserted", "deleted", "link",
])
const rolePattern = /^var\(--color-syntax-([a-z]+)[,)]/

function escapeHTML(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

function tokenClass(token: ThemedToken): string {
  const role = token.color === undefined ? undefined : rolePattern.exec(token.color)?.[1]
  const classes = role !== undefined && roles.has(role) ? [`hl-${role}`] : []
  const fontStyle = token.fontStyle ?? 0
  if (fontStyle & 1) classes.push("hl-italic")
  if (fontStyle & 2) classes.push("hl-bold")
  return classes.join(" ")
}

// SyntaxRun is one token of a row: its length in UTF-16 code units and its
// `hl-*` classes, "" for unstyled text. A row's runs spell the row exactly.
export interface SyntaxRun {
  length: number
  className: string
}

// lineRuns returns a row's runs, or null when the tokens do not spell the
// row exactly: navigation maps clicks to columns through the rendered text,
// and the editor places runs by offset, so both need the source itself.
function lineRuns(tokens: readonly ThemedToken[], line: string): SyntaxRun[] | null {
  if (tokens.map((token) => token.content).join("") !== line) return null
  return tokens.map((token) => ({ length: token.content.length, className: tokenClass(token) }))
}

// renderLine returns escaped HTML for one line, or the escaped line itself
// when the tokens do not spell it exactly.
function renderLine(tokens: readonly ThemedToken[], line: string): string {
  const runs = lineRuns(tokens, line)
  if (!runs) return escapeHTML(line)
  let html = ""
  let offset = 0
  for (const run of runs) {
    const text = escapeHTML(line.slice(offset, offset + run.length))
    offset += run.length
    html += run.className ? `<span class="${run.className}">${text}</span>` : text
  }
  return html
}

// tokenRows tokenizes source into one token row per viewer row
// (splitSourceLines), or null when the language has no lexer or
// highlighting fails. Syntax recognition never blocks viewing.
function tokenRows(highlights: HighlightsModule, source: string, language: string): { rows: ThemedToken[][]; lines: string[] } | null {
  if (isPlainLanguage(language) || !highlights.isSupportedLanguage(language)) return null
  const lines = splitSourceLines(source)
  let tokens: ThemedToken[][]
  try {
    tokens = highlights.codeToTokens(source.replace(/\r\n?/g, "\n"), {
      lang: language,
      theme: SYNTAX_THEME,
      tokenizeMaxLineLength: TOKENIZE_MAX_LINE_LENGTH,
    }).tokens
  } catch {
    return null
  }
  // A final line break yields an empty last row, which the viewer drops.
  const rows = tokens.length > 1 && tokens.at(-1)?.length === 0 ? tokens.slice(0, -1) : tokens
  return rows.length === lines.length ? { rows, lines } : null
}

// highlightLines returns escaped HTML per viewer row (splitSourceLines), or
// null when the language has no lexer or highlighting fails; callers then
// show plain text.
export function highlightLines(highlights: HighlightsModule, source: string, language: string): string[] | null {
  const tokenized = tokenRows(highlights, source, language)
  return tokenized ? tokenized.rows.map((row, index) => renderLine(row, tokenized.lines[index] ?? "")) : null
}

// highlightRuns returns each viewer row's runs, as highlightLines rows them,
// for views that style text in place, such as the editor (decision 0196). A
// row whose tokens do not spell it is null, and shows plain.
export function highlightRuns(highlights: HighlightsModule, source: string, language: string): (SyntaxRun[] | null)[] | null {
  const tokenized = tokenRows(highlights, source, language)
  return tokenized ? tokenized.rows.map((row, index) => lineRuns(row, tokenized.lines[index] ?? "")) : null
}

// isSyntaxRuns reports highlightRuns' result, as a worker sends it.
export function isSyntaxRuns(value: unknown): value is (SyntaxRun[] | null)[] | null {
  return value === null || (Array.isArray(value) && value.every((row: unknown) => row === null
    || (Array.isArray(row) && row.every((run: unknown) => typeof run === "object" && run !== null
      && "length" in run && typeof run.length === "number" && "className" in run && typeof run.className === "string"))))
}
