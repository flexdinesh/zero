import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"

import { themeOptions } from "../settings/theme.ts"

const themesCSS = readFileSync(new URL("themes.css", import.meta.url), "utf8")
const tokensCSS = readFileSync(new URL("tokens.css", import.meta.url), "utf8")

// Theme values are the colors and shadows tokens.css declares in @theme.
const themeBlock = /@theme\s*\{([^}]*)\}/.exec(tokensCSS)?.[1] ?? ""
const themeValues = [...themeBlock.matchAll(/(--(?:color|shadow)-[a-z-]+):/g)].map((match) => match[1])

function namedThemes(): Map<string, Map<string, string>> {
  const themes = new Map<string, Map<string, string>>()
  for (const [, name, body] of themesCSS.matchAll(/:root\[data-theme="([^"]+)"\]\s*\{([^}]*)\}/g)) {
    themes.set(name, new Map([...body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map(([, key, value]) => [key, value.trim()])))
  }
  return themes
}

// Light and Dark are the two sides of each light-dark() color in @theme.
function defaultThemes(): Map<string, Map<string, string>> {
  const light = new Map<string, string>()
  const dark = new Map<string, string>()
  for (const [, key, value] of themeBlock.matchAll(/(--color-[a-z-]+):\s*([^;]+);/g)) {
    const pair = /^light-dark\(([^,]+),\s*(.+)\)$/.exec(value.trim())
    light.set(key, pair ? pair[1].trim() : value.trim())
    dark.set(key, pair ? pair[2].trim() : value.trim())
  }
  return new Map([["light", light], ["dark", dark]])
}

function allThemes(): Map<string, Map<string, string>> {
  return new Map([...defaultThemes(), ...namedThemes()])
}

function channels(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  assert.ok(match, `${hex} is a 6-digit hex color`)
  return [Number.parseInt(match[1], 16) / 255, Number.parseInt(match[2], 16) / 255, Number.parseInt(match[3], 16) / 255]
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].toSorted((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

function hue(hex: string): number {
  const [r, g, b] = channels(hex)
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)
  if (delta === 0) return 0
  const sector = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4
  return (sector * 60 + 360) % 360
}

// ground is --color-workspace-chrome, which the rail, sidebar, tabs, and
// status bar sit on (decision 0210): Zero's canvas, else a dark theme's
// canvas and a light one's secondary surface.
function ground(name: string, values: Map<string, string>): string {
  const value = (key: string) => values.get(`--color-${key}`) ?? ""
  const light = luminance(value("surface")) > 0.5
  return light && name !== "light" ? value("surface-secondary") : value("canvas")
}

const textRoles = [
  "text-primary", "text-secondary", "text-muted", "accent", "success", "warning", "destructive",
  "syntax-keyword", "syntax-type", "syntax-function", "syntax-variable", "syntax-string", "syntax-number", "syntax-operator",
]

test("every named theme has exactly one themes.css block", () => {
  const named = themeOptions.map((option) => option.value).filter((value) => value !== "system" && value !== "light" && value !== "dark")
  assert.deepEqual([...namedThemes().keys()].toSorted(), named.toSorted())
})

test("named themes override every theme value", () => {
  assert.ok(themeValues.length > 0)
  for (const [name, values] of namedThemes()) {
    assert.deepEqual([...values.keys()].toSorted(), themeValues.toSorted(), name)
  }
})

test("every theme keeps text, status, links, and code readable", () => {
  for (const [name, values] of allThemes()) {
    const value = (key: string) => values.get(`--color-${key}`) ?? ""
    for (const ground of ["surface", "surface-secondary"]) {
      for (const role of textRoles) {
        const ratio = contrast(value(role), value(ground))
        assert.ok(ratio >= 4.5, `${name}: ${role} on ${ground} is ${ratio.toFixed(2)}:1`)
      }
      const comment = contrast(value("syntax-comment"), value(ground))
      assert.ok(comment >= 3, `${name}: syntax-comment on ${ground} is ${comment.toFixed(2)}:1`)
    }
    const onAccent = contrast(value("on-accent"), value("accent"))
    assert.ok(onAccent >= 4.5, `${name}: on-accent on accent is ${onAccent.toFixed(2)}:1`)
    const selected = contrast(value("accent-hover"), value("accent-subtle"))
    assert.ok(selected >= 4.5, `${name}: accent-hover on accent-subtle is ${selected.toFixed(2)}:1`)
  }
})

test("every theme keeps additions and deletions distinct hues", () => {
  for (const [name, values] of allThemes()) {
    const distance = Math.abs(hue(values.get("--color-success") ?? "") - hue(values.get("--color-destructive") ?? ""))
    assert.ok(Math.min(distance, 360 - distance) >= 60, `${name}: success and destructive hues are ${distance.toFixed(0)}° apart`)
  }
})

test("every theme keeps sidebar, tab, and status text readable on the ground", () => {
  for (const [name, values] of allThemes()) {
    for (const role of ["text-primary", "text-secondary", "text-muted", "accent", "success", "warning", "destructive"]) {
      const ratio = contrast(values.get(`--color-${role}`) ?? "", ground(name, values))
      assert.ok(ratio >= 4.5, `${name}: ${role} on the ground is ${ratio.toFixed(2)}:1`)
    }
  }
})

// Fields are a hover fill without an edge (decision 0210); the ink their
// placeholders take holds 4.5:1 on it, wherever a field sits.
test("every theme keeps field text readable on the field fill", () => {
  const fill = Number(/--color-hover:\s*color-mix\(in srgb, var\(--color-text-primary\) (\d+)%, transparent\)/.exec(tokensCSS)?.[1])
  const ink = Number(/--color-field-ink:\s*color-mix\(in srgb, var\(--color-text-primary\) (\d+)%, var\(--color-text-secondary\)\)/.exec(tokensCSS)?.[1])
  assert.ok(fill > 0 && ink > 0, "fields are a hover fill with a primary-leaning ink")
  for (const [name, values] of allThemes()) {
    const value = (key: string) => values.get(`--color-${key}`) ?? ""
    const text = mix(value("text-primary"), value("text-secondary"), ink / 100)
    for (const [under, color] of [["the ground", ground(name, values)], ["surface", value("surface")], ["surface-raised", value("surface-raised")]]) {
      const ratio = contrast(text, mix(value("text-primary"), color, fill / 100))
      assert.ok(ratio >= 4.5, `${name}: field text over ${under} is ${ratio.toFixed(2)}:1`)
    }
  }
})

// mix is CSS color-mix(in srgb, a p, b) for 6-digit hex colors.
function mix(a: string, b: string, p: number): string {
  const [ca, cb] = [channels(a), channels(b)]
  return `#${ca.map((value, index) => Math.round((value * p + (cb[index] ?? 0) * (1 - p)) * 255).toString(16).padStart(2, "0")).join("")}`
}

// The selection fill is a text-primary ink layer (decision 0109); on each
// ground the mark holds 3:1 and selected text holds 4.5:1.
test("every theme's selection fill keeps its mark and text readable", () => {
  const zero = /:root:is\(\[data-theme="system"\][^{]*\{([^}]*)\}/.exec(themesCSS)?.[1] ?? ""
  const zeroLight = (key: string) => new RegExp(`--color-${key}:\\s*light-dark\\((#[0-9a-f]{6})`).exec(zero)?.[1]
  const share = Number(/--color-selected:\s*color-mix\(in srgb, var\(--color-text-primary\) (\d+)%, transparent\)/.exec(tokensCSS)?.[1])
  assert.ok(share > 0, "--color-selected is a text-primary ink layer")
  for (const [name, values] of allThemes()) {
    const value = (key: string) => (name === "light" ? zeroLight(key) : undefined) ?? values.get(`--color-${key}`) ?? ""
    const chrome = ground(name, values)
    for (const [ground, color] of [["surface", value("surface")], ["surface-secondary", value("surface-secondary")], ["surface-raised", value("surface-raised")], ["workspace-chrome", chrome]]) {
      const fill = mix(value("text-primary"), color, share / 100)
      const mark = contrast(value("accent"), fill)
      assert.ok(mark >= 3, `${name}: selection mark (accent) on the selection fill over ${ground} is ${mark.toFixed(2)}:1`)
      const text = contrast(value("text-primary"), fill)
      assert.ok(text >= 4.5, `${name}: selected text on the selection fill over ${ground} is ${text.toFixed(2)}:1`)
    }
  }
})

test("every theme's selection mark and checkbox edges hold 3:1 against their grounds", () => {
  const zero = /:root:is\(\[data-theme="system"\][^{]*\{([^}]*)\}/.exec(themesCSS)?.[1] ?? ""
  const zeroLight = (key: string) => new RegExp(`--color-${key}:\\s*light-dark\\((#[0-9a-f]{6})`).exec(zero)?.[1]
  for (const [name, values] of allThemes()) {
    const value = (key: string) => (name === "light" ? zeroLight(key) : undefined) ?? values.get(`--color-${key}`) ?? ""
    const chrome = ground(name, values)
    const field = value("field-border") || mix(value("text-muted"), value("surface"), 0.9)
    for (const [ground, color] of [["surface", value("surface")], ["surface-secondary", value("surface-secondary")], ["surface-raised", value("surface-raised")], ["workspace-chrome", chrome]]) {
      const edge = contrast(field, color)
      assert.ok(edge >= 3, `${name}: field-border on ${ground} is ${edge.toFixed(2)}:1`)
    }
    for (const [ground, color] of [["surface", value("surface")], ["surface-secondary", value("surface-secondary")], ["workspace-chrome", chrome], ["accent-subtle", value("accent-subtle")]]) {
      const mark = contrast(value("accent"), color)
      assert.ok(mark >= 3, `${name}: selection mark (accent) on ${ground} is ${mark.toFixed(2)}:1`)
    }
  }
})
