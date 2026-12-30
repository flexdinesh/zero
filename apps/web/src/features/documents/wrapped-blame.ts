// Wrapped Source lines keep the active line's blame out of the flow (decision
// 0201): it sits after the last character of the line's last visual line, in
// the room left before the row's end space, so it never adds a row.

export interface BlameBox {
  left: number
  top: number
  right: number
  bottom: number
}

export interface BlamePlace {
  // left and top are relative to the row.
  left: number
  top: number
  // room is the width left for the gap and the label, never negative.
  room: number
}

export interface WrappedBlameInput {
  row: BlameBox
  // content is the code's box; an empty line places blame at its start.
  content: BlameBox
  // lastLine is the last visual line's last text box, null for an empty line.
  lastLine: BlameBox | null
  // lineEnd is the end space the code keeps before the row's edge.
  lineEnd: number
  lineHeight: number
}

// wrappedBlamePlace puts blame at the top of the visual line holding the
// text's end: a text box is the glyphs' height, shorter than the line.
export function wrappedBlamePlace({ row, content, lastLine, lineEnd, lineHeight }: WrappedBlameInput): BlamePlace {
  if (!lastLine) return { left: content.left - row.left, top: content.top - row.top, room: Math.max(0, row.right - lineEnd - content.left) }
  const middle = (lastLine.top + lastLine.bottom) / 2 - content.top
  const visualLine = lineHeight > 0 ? Math.max(0, Math.floor(middle / lineHeight)) : 0
  return {
    left: lastLine.right - row.left,
    top: content.top - row.top + visualLine * lineHeight,
    room: Math.max(0, row.right - lineEnd - lastLine.right),
  }
}
