import { expect, test, type Page } from "@playwright/test"
import { rootParam } from "./fixture-root.ts"

// openColorTheme runs Preferences: Color Theme from the command palette.
async function openColorTheme(page: Page) {
  // The palette shortcut listens once the workspace has rendered.
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible()
  await page.keyboard.press("ControlOrMeta+Shift+P")
  const palette = page.getByRole("dialog", { name: "Command palette" })
  await palette.getByRole("combobox", { name: "Command" }).fill("color theme")
  await page.keyboard.press("Enter")
  const picker = page.getByRole("dialog", { name: "Color Theme" })
  await expect(picker).toBeVisible()
  return picker
}

function storedTheme(page: Page) {
  return page.evaluate(() => window.localStorage.getItem("zero-theme"))
}

test("a dev server on the same origin keeps its theme separate", async ({ page }) => {
  const url = `/?project=${rootParam}`
  await page.goto(url)
  await page.evaluate(() => localStorage.setItem("zero-theme", "nord"))
  const isShell = (url: URL) => url.pathname === "/" || url.pathname === "/view"
  await page.route(isShell, async (route) => {
    const response = await route.fetch()
    const html = await response.text()
    await route.fulfill({ response, body: html.replace('data-install="zero"', 'data-install="zero-dev"') })
  })
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-install", "zero-dev")
  // Zero Dev is told apart from stable in its tab and its chrome (decision 0225).
  await expect(page).toHaveTitle(/Zero Dev$/)
  await expect(page.getByRole("link", { name: "zero home" }).locator("svg")).toHaveAttribute("data-tone", "dev")
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark")
  const picker = await openColorTheme(page)
  await picker.getByRole("combobox").fill("tokyo")
  await page.keyboard.press("Enter")
  await expect.poll(() => page.evaluate(() => localStorage.getItem("zero-dev-theme"))).toBe("tokyo-night")
  expect(await storedTheme(page)).toBe("nord")
  await page.unroute(isShell)
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-theme", "nord")
})

test("the Color Theme pick previews on arrows, reverts on Escape, and keeps on Enter", async ({ page }) => {
  await page.goto(`/?project=${rootParam}`)
  const html = page.locator("html")

  const picker = await openColorTheme(page)
  const input = picker.getByRole("combobox", { name: "Color theme" })
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute("placeholder", "Select Color Theme (Up/Down Keys to Preview)")
  await expect(picker.getByRole("group", { name: "light themes" })).toBeVisible()
  await expect(picker.getByRole("group", { name: "dark themes" })).toBeVisible()
  await expect(picker.getByRole("option", { name: "Zero Dark", exact: true })).toHaveAttribute("aria-selected", "true")

  await page.keyboard.press("ArrowUp")
  await expect(html).toHaveAttribute("data-theme", "white")
  await expect(html).toHaveClass(/light/)
  await page.keyboard.press("ArrowUp")
  await expect(html).toHaveAttribute("data-theme", "solarized-light")
  expect(await storedTheme(page)).toBeNull()

  await page.keyboard.press("Escape")
  await expect(picker).toBeHidden()
  await expect(html).toHaveAttribute("data-theme", "dark")
  expect(await storedTheme(page)).toBeNull()

  await openColorTheme(page)
  await input.fill("tokyo")
  await expect(html).toHaveAttribute("data-theme", "tokyo-night")
  await expect(html).toHaveClass(/dark/)
  await page.keyboard.press("Enter")
  await expect(picker).toBeHidden()
  await expect(html).toHaveAttribute("data-theme", "tokyo-night")
  expect(await storedTheme(page)).toBe("tokyo-night")

  await page.reload()
  await expect(html).toHaveAttribute("data-theme", "tokyo-night")
  // Keys reach the workspace once its page loads (decision 0192).
  await expect(page.getByRole("navigation", { name: "Views" })).toBeVisible()
  await page.keyboard.press("ControlOrMeta+Shift+P")
  await expect(page.getByRole("option", { name: "Preferences: Color Theme, Tokyo Night" })).toBeVisible()
  await page.keyboard.press("Escape")
})

test("the reopened command palette scrolls the active option and returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 480 })
  await page.goto(`/?project=${rootParam}`)
  const opener = page.getByRole("button", { name: "Settings", exact: true })
  const palette = page.getByRole("dialog", { name: "Command palette" })
  const input = palette.getByRole("combobox", { name: "Command" })
  for (let run = 0; run < 2; run++) {
    await opener.focus()
    await page.keyboard.press("F1")
    await expect(input).toBeFocused()
    const initiallyActive = await input.getAttribute("aria-activedescendant")
    for (let index = 0; index < 12; index++) await input.press("ArrowDown")
    await expect(input).not.toHaveAttribute("aria-activedescendant", initiallyActive ?? "")
    await expect(palette.getByRole("option", { selected: true })).toBeInViewport()
    await input.press("Escape")
    await expect(palette).toBeHidden()
    await expect(opener).toBeFocused()
  }
})
