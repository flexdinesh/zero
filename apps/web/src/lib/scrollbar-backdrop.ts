// An overlay scrollbar's backdrop (decision 0204): the first opaque
// background behind its scroll area, nearest first. Thumbs mix their ink over
// it, so they are opaque and the rows under them stay behind.

// colorAlpha is the alpha of a computed CSS color: rgb()/rgba() with commas
// or spaces, and the slash form of color(), oklch(), and the like. A color
// without an alpha is opaque; transparent is 0; anything else is null.
export function colorAlpha(value: string): number | null {
  const color = value.trim().toLowerCase()
  if (color === "transparent") return 0
  const open = color.indexOf("(")
  if (open < 0 || !color.endsWith(")")) return null
  const inner = color.slice(open + 1, -1).trim()
  const slash = inner.lastIndexOf("/")
  if (slash >= 0) return alphaOf(inner.slice(slash + 1))
  const commas = inner.split(",")
  if (color.startsWith("rgba(") || color.startsWith("hsla(")) return commas.length === 4 ? alphaOf(commas[3] ?? "") : null
  return 1
}

function alphaOf(part: string): number | null {
  const text = part.trim()
  const number = Number.parseFloat(text)
  if (!Number.isFinite(number)) return null
  return text.endsWith("%") ? number / 100 : number
}

// opaqueBackdrop is the first fully opaque color in colors, nearest first,
// or null when every one shows through.
export function opaqueBackdrop(colors: readonly string[]): string | null {
  return colors.find((color) => colorAlpha(color) === 1) ?? null
}
