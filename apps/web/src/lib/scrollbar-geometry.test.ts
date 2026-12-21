import assert from "node:assert/strict"
import test from "node:test"

import { cornerClearance, innerRadius, intersect, minThumb, overflows, parseRadius, scrollForDrag, scrollForPage, thumbFor, type Rounded } from "./scrollbar-geometry.ts"

test("a scroller overflows only by a whole pixel or more", () => {
  assert.equal(overflows({ client: 500, content: 500, scroll: 0 }), false)
  assert.equal(overflows({ client: 500, content: 500.5, scroll: 0 }), false)
  assert.equal(overflows({ client: 500, content: 501, scroll: 0 }), true)
})

test("the thumb is the visible share of the content, placed by the scrolled share", () => {
  const metrics = { client: 500, content: 2000, scroll: 0 }
  assert.deepEqual(thumbFor(metrics, 500), { offset: 0, length: 125 })
  assert.deepEqual(thumbFor({ ...metrics, scroll: 750 }, 500), { offset: 187.5, length: 125 })
  assert.deepEqual(thumbFor({ ...metrics, scroll: 1500 }, 500), { offset: 375, length: 125 })
})

test("a long document's thumb keeps a grabbable length", () => {
  const thumb = thumbFor({ client: 500, content: 500_000, scroll: 499_500 }, 500)
  assert.equal(thumb.length, minThumb)
  assert.equal(thumb.offset, 500 - minThumb)
})

test("overscroll clamps the thumb to its track", () => {
  const metrics = { client: 500, content: 2000, scroll: 0 }
  assert.equal(thumbFor({ ...metrics, scroll: -40 }, 500).offset, 0)
  assert.equal(thumbFor({ ...metrics, scroll: 1600 }, 500).offset, 375)
})

test("content that fits fills the track", () => {
  assert.deepEqual(thumbFor({ client: 500, content: 400, scroll: 0 }, 500), { offset: 0, length: 500 })
})

test("dragging the thumb moves the content by the track's ratio, within its range", () => {
  const metrics = { client: 500, content: 2000, scroll: 0 }
  // The thumb moves through 375px while the content moves through 1500px.
  assert.equal(scrollForDrag(metrics, 500, 0, 75), 300)
  assert.equal(scrollForDrag(metrics, 500, 300, -75), 0)
  assert.equal(scrollForDrag(metrics, 500, 0, -10), 0)
  assert.equal(scrollForDrag(metrics, 500, 1400, 200), 1500)
  assert.equal(scrollForDrag({ client: 500, content: 400, scroll: 0 }, 500, 0, 50), 0)
})

test("a press on the track pages toward it; a press on the thumb does not", () => {
  const metrics = { client: 500, content: 2000, scroll: 750 }
  // The thumb spans 187.5 to 312.5.
  assert.equal(scrollForPage(metrics, 500, 400), 1250)
  assert.equal(scrollForPage(metrics, 500, 50), 250)
  assert.equal(scrollForPage(metrics, 500, 250), 750)
  assert.equal(scrollForPage({ ...metrics, scroll: 1400 }, 500, 499), 1500)
  assert.equal(scrollForPage({ ...metrics, scroll: 100 }, 500, 0), 0)
})

test("intersect clips one box to another", () => {
  const pane = { left: 0, top: 100, right: 800, bottom: 900 }
  assert.deepEqual(intersect({ left: 10, top: 50, right: 300, bottom: 400 }, pane), { left: 10, top: 100, right: 300, bottom: 400 })
  assert.equal(intersect({ left: 10, top: 950, right: 300, bottom: 1000 }, pane), null)
})

const square = { x: 0, y: 0 }
const round = (r: number) => ({ x: r, y: r })
// page is a 9px inner corner on every side, as the floating page draws.
function page(box: Rounded["box"], r = 9): Rounded {
  return { box, topRight: round(r), bottomRight: round(r), bottomLeft: round(r) }
}

test("a computed radius reads in pixels, one value or two", () => {
  assert.deepEqual(parseRadius("10px"), { x: 10, y: 10 })
  assert.deepEqual(parseRadius("10px 6px"), { x: 10, y: 6 })
  assert.deepEqual(parseRadius("0px"), square)
  assert.deepEqual(parseRadius("50%"), square)
})

test("a corner's curve inside its border is the radius less that border", () => {
  assert.deepEqual(innerRadius({ x: 10, y: 10 }, 1, 1), { x: 9, y: 9 })
  assert.deepEqual(innerRadius({ x: 1, y: 0 }, 2, 2), square)
})

test("a vertical lane keeps clear of the rounded corners at both its ends", () => {
  const area = { left: 0, top: 40, right: 800, bottom: 500 }
  const lane = { left: 790, top: 40, right: 800, bottom: 500 }
  assert.deepEqual(cornerClearance(lane, "y", [page(area)]), { start: 9, end: 9 })
})

test("a horizontal lane keeps clear of the bottom corners", () => {
  const area = { left: 0, top: 40, right: 800, bottom: 500 }
  const lane = { left: 0, top: 490, right: 800, bottom: 500 }
  assert.deepEqual(cornerClearance(lane, "x", [page(area)]), { start: 9, end: 9 })
})

test("only corners at a lane's own ends count", () => {
  // A list under a card's header: the card's bottom corner is the lane's
  // end, its top corner is above the lane's start.
  const card = { left: 0, top: 40, right: 300, bottom: 400 }
  const lane = { left: 290, top: 68, right: 300, bottom: 400 }
  assert.deepEqual(cornerClearance(lane, "y", [page(card)]), { start: 0, end: 9 })
  // A lane away from the card's right edge meets none of its corners.
  assert.deepEqual(cornerClearance({ ...lane, left: 190, right: 200 }, "y", [page(card)]), { start: 0, end: 0 })
})

test("square areas leave a lane its whole edge", () => {
  const area = { left: 0, top: 0, right: 800, bottom: 500 }
  const flat = { box: area, topRight: square, bottomRight: square, bottomLeft: square }
  assert.deepEqual(cornerClearance({ left: 790, top: 0, right: 800, bottom: 500 }, "y", [flat]), { start: 0, end: 0 })
  assert.deepEqual(cornerClearance({ left: 790, top: 0, right: 800, bottom: 500 }, "y", []), { start: 0, end: 0 })
})

test("the largest curve at an end wins, within a pixel of rounding", () => {
  const area = { left: 0, top: 40, right: 800, bottom: 500 }
  const lane = { left: 790.4, top: 40.5, right: 800.4, bottom: 500 }
  const dialog = { box: area, topRight: round(11), bottomRight: square, bottomLeft: square }
  assert.deepEqual(cornerClearance(lane, "y", [page(area), dialog]), { start: 11, end: 9 })
})

test("a vertical lane clears by a corner's vertical radius, a horizontal one by its horizontal", () => {
  const area = { left: 0, top: 0, right: 800, bottom: 500 }
  const oval = { box: area, topRight: { x: 4, y: 12 }, bottomRight: { x: 6, y: 14 }, bottomLeft: { x: 8, y: 2 } }
  assert.deepEqual(cornerClearance({ left: 790, top: 0, right: 800, bottom: 500 }, "y", [oval]), { start: 12, end: 14 })
  assert.deepEqual(cornerClearance({ left: 0, top: 490, right: 800, bottom: 500 }, "x", [oval]), { start: 8, end: 6 })
})
