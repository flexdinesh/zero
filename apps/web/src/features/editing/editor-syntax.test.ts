import assert from "node:assert/strict"
import test from "node:test"

import * as highlights from "@pierre/highlights"

import { highlightRuns } from "../../highlighting/syntax-highlight.ts"
import { syntaxRanges, type BufferLine } from "./editor-syntax.ts"

function bufferLines(text: string): BufferLine[] {
  let from = 0
  return text.split("\n").map((line) => {
    const entry = { from, length: line.length }
    from += line.length + 1
    return entry
  })
}

test("highlighted rows land on the buffer's offsets with Source's classes", () => {
  const text = "package main\n\nfunc main() {}\n"
  const rows = highlightRuns(highlights, text, "go")
  assert.ok(rows)
  const ranges = syntaxRanges(bufferLines(text), rows)
  const spans = ranges.map((range) => [text.slice(range.from, range.to), range.className])
  assert.deepEqual(spans[0], ["package ", "hl-keyword"])
  assert.ok(spans.some(([span, className]) => span.trim() === "func" && className === "hl-keyword"))
  assert.ok(ranges.every((range) => range.to <= text.length && range.from < range.to))
})

test("rows that do not match the buffer place nothing", () => {
  const rows = [[{ length: 3, className: "hl-keyword" }]]
  // Typed since the request: the line is longer than its row.
  assert.deepEqual(syntaxRanges([{ from: 0, length: 5 }], rows), [])
  // A line more or less than the rows.
  assert.deepEqual(syntaxRanges([{ from: 0, length: 3 }, { from: 4, length: 1 }], rows), [])
  assert.deepEqual(syntaxRanges([{ from: 0, length: 3 }, { from: 4, length: 0 }], rows), [{ from: 0, to: 3, className: "hl-keyword" }])
  assert.deepEqual(syntaxRanges([{ from: 0, length: 3 }], [null]), [])
})
