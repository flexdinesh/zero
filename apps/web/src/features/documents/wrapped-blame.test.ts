import assert from "node:assert/strict"
import test from "node:test"

import { wrappedBlamePlace } from "./wrapped-blame.ts"

const row = { left: 100, top: 400, right: 900, bottom: 466 }
const content = { left: 150, top: 400, right: 900, bottom: 466 }
const lineHeight = 22

test("wrapped blame follows the last visual line's last character, on its line box", () => {
  // Glyph boxes sit inside the line box; blame takes the line's top.
  const lastLine = { left: 150, top: 447, right: 420, bottom: 463 }
  assert.deepEqual(wrappedBlamePlace({ row, content, lastLine, lineEnd: 40, lineHeight }), { left: 320, top: 44, room: 440 })
})

test("an empty wrapped line's blame starts at the code", () => {
  assert.deepEqual(wrappedBlamePlace({ row, content, lastLine: null, lineEnd: 40, lineHeight }), { left: 50, top: 0, room: 710 })
})

test("a last visual line reaching the end space leaves blame no room", () => {
  const lastLine = { left: 150, top: 425, right: 880, bottom: 441 }
  assert.deepEqual(wrappedBlamePlace({ row, content, lastLine, lineEnd: 40, lineHeight }), { left: 780, top: 22, room: 0 })
})
