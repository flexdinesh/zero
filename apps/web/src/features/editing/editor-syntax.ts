import type { SyntaxRun } from "../../highlighting/syntax-highlight.ts"

// SyntaxRange is a styled span of the editor's text: Source's `hl-*`
// classes over buffer offsets (decision 0196).
export interface SyntaxRange {
  from: number
  to: number
  className: string
}

// BufferLine is where a buffer line starts and how long it is, without its
// line break.
export interface BufferLine {
  from: number
  length: number
}

// syntaxRanges places highlighted rows on the buffer's lines, in order. The
// highlighter drops a final empty row, so one row fewer than lines is the
// buffer's trailing line break. Rows that do not spell their line, or a
// row count that does not match, place nothing: the text shows plain.
export function syntaxRanges(lines: readonly BufferLine[], rows: readonly (readonly SyntaxRun[] | null)[]): SyntaxRange[] {
  const trailingBreak = rows.length === lines.length - 1 && lines.at(-1)?.length === 0
  if (rows.length !== lines.length && !trailingBreak) return []
  const ranges: SyntaxRange[] = []
  for (const [index, row] of rows.entries()) {
    const line = lines[index]
    if (!row || !line || row.reduce((length, run) => length + run.length, 0) !== line.length) continue
    let offset = line.from
    for (const run of row) {
      if (run.className && run.length > 0) ranges.push({ from: offset, to: offset + run.length, className: run.className })
      offset += run.length
    }
  }
  return ranges
}
