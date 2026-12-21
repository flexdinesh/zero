import { innerRadius, parseRadius, type Box, type Rounded } from "./scrollbar-geometry.ts"

// Corners are the inner radii of the corners a scrollbar lane can meet.
export type Corners = Omit<Rounded, "box">

// cornersOf reads an element's rounded corners from its computed style, or
// null when every corner a lane can meet is square. Styles change only with
// the element or the viewport, so callers read it then, not per frame.
export function cornersOf(element: Element): Corners | null {
  const style = getComputedStyle(element)
  const width = (value: string) => parseFloat(value) || 0
  const top = width(style.borderTopWidth)
  const right = width(style.borderRightWidth)
  const bottom = width(style.borderBottomWidth)
  const left = width(style.borderLeftWidth)
  const corners = {
    topRight: innerRadius(parseRadius(style.borderTopRightRadius), right, top),
    bottomRight: innerRadius(parseRadius(style.borderBottomRightRadius), right, bottom),
    bottomLeft: innerRadius(parseRadius(style.borderBottomLeftRadius), left, bottom),
  }
  const rounded = Object.values(corners).some((radius) => radius.x > 0 || radius.y > 0)
  return rounded ? corners : null
}

// paddingBox is an element's box inside its borders, in viewport pixels.
export function paddingBox(element: Element): Box {
  const rect = element.getBoundingClientRect()
  const left = rect.left + element.clientLeft
  const top = rect.top + element.clientTop
  return { left, top, right: left + element.clientWidth, bottom: top + element.clientHeight }
}
