import assert from "node:assert/strict"
import test from "node:test"

import { colorAlpha, opaqueBackdrop } from "./scrollbar-backdrop.ts"

test("computed colors report their alpha", () => {
  assert.equal(colorAlpha("rgb(46, 50, 59)"), 1)
  assert.equal(colorAlpha("rgba(0, 0, 0, 0)"), 0)
  assert.equal(colorAlpha("rgba(36, 39, 44, 0.08)"), 0.08)
  assert.equal(colorAlpha("rgb(36 39 44 / 50%)"), 0.5)
  assert.equal(colorAlpha("color(srgb 0.1 0.2 0.3 / 0.12)"), 0.12)
  assert.equal(colorAlpha("color(srgb 0.1 0.2 0.3)"), 1)
  assert.equal(colorAlpha("oklch(0.3 0.02 260)"), 1)
  assert.equal(colorAlpha("transparent"), 0)
  assert.equal(colorAlpha("currentcolor"), null)
  assert.equal(colorAlpha("rgba(1, 2, 3)"), null)
})

test("the backdrop is the nearest opaque background", () => {
  assert.equal(opaqueBackdrop(["rgba(0, 0, 0, 0)", "color(srgb 0 0 0 / 0.08)", "rgb(46, 50, 59)", "rgb(255, 255, 255)"]), "rgb(46, 50, 59)")
  assert.equal(opaqueBackdrop(["rgb(249, 250, 251)"]), "rgb(249, 250, 251)")
})

test("no backdrop when every background shows through", () => {
  assert.equal(opaqueBackdrop([]), null)
  assert.equal(opaqueBackdrop(["rgba(0, 0, 0, 0)", "transparent"]), null)
})
