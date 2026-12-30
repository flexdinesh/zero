import { expect, test } from "@playwright/test"
import { rootParam } from "./fixture-root.ts"

// Selection and focus paint edge to edge; selection is a fill with no ring,
// and trailing content keeps 4px clear of the lane (decisions 0149, 0204).
test("shared list buttons paint selection and focus edge to edge", async ({ page }) => {
  await page.goto(`/?project=${rootParam}`)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const categories = page.getByRole("navigation", { name: "Settings categories" })
  const row = categories.getByRole("button", { name: "Code Navigation" })
  await row.click()
  await row.press("Space")
  const paint = await row.evaluate((element) => {
    const row = getComputedStyle(element)
    const state = getComputedStyle(element, "::before")
    return {
      inset: Number.parseFloat(state.right),
      contentInset: Number.parseFloat(row.paddingRight),
      background: state.backgroundColor,
      shadow: state.boxShadow,
      outline: state.outlineStyle,
      rowShadow: row.boxShadow,
      rowOutline: row.outlineStyle,
    }
  })
  const lane = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement)
    return Number.parseFloat(root.getPropertyValue("--scrollbar-size")) * Number.parseFloat(root.fontSize)
  })
  expect(paint.inset).toBe(0)
  expect(paint.contentInset - lane).toBeCloseTo(4, 1)
  expect(paint.background).not.toBe("rgba(0, 0, 0, 0)")
  expect(paint.shadow).toBe("none")
  expect(paint.outline).toBe("solid")
  expect(paint.rowShadow).toBe("none")
  expect(paint.rowOutline).toBe("none")
})

test("settings categories, global search, and modified filter compose and recover", async ({ page }) => {
  await page.goto(`/?project=${rootParam}`)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true })
  const categories = dialog.getByRole("navigation", { name: "Settings categories" })
  const search = dialog.getByRole("searchbox", { name: "Search settings" })
  const modified = dialog.getByRole("button", { name: "Show modified settings" })
  await expect(search).toBeFocused()
  await expect(dialog.getByRole("status")).toHaveText("6 settings")
  // A browser cannot show desktop notifications, so it offers no settings for them.
  await expect(categories.getByRole("button", { name: "Notifications" })).toHaveCount(0)
  await categories.getByRole("button", { name: "Code Navigation" }).click()
  await expect(dialog.getByRole("group", { name: "Code Navigation: Language Servers" })).toBeVisible()
  await expect(dialog.getByRole("spinbutton")).toHaveCount(0)
  await search.fill("nord")
  await expect(dialog.getByRole("status")).toHaveText("1 setting")
  const theme = dialog.getByRole("combobox", { name: "Appearance: Theme" })
  await theme.selectOption("nord")
  await modified.click()
  await expect(modified).toHaveAttribute("aria-pressed", "true")
  await expect(theme).toHaveValue("nord")
  await dialog.getByRole("button", { name: "Reset Theme", exact: true }).click()
  await expect(modified).toBeFocused()
  await expect(dialog.getByRole("status")).toHaveText("0 settings")
  await dialog.getByRole("button", { name: "Clear filters" }).click()
  await expect(search).toBeFocused()
  await expect(dialog.getByRole("status")).toHaveText("6 settings")
  await search.fill("nothing matches")
  await dialog.getByRole("button", { name: "Clear settings search" }).click()
  await expect(search).toHaveValue("")
  await expect(search).toBeFocused()
  await search.fill("font")
  await dialog.getByRole("spinbutton").focus()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeVisible()
  await expect(search).toHaveValue("")
  await expect(search).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeFocused()
})

// Rows paint nothing under the pointer; only their controls answer it
// (decision 0224).
test("controls answer the pointer, rows do not, and a reset keeps focus on its setting", async ({ page }) => {
  await page.goto(`/?project=${rootParam}`)
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true })
  const row = dialog.locator('[data-setting="theme"]')
  const paint = () => row.evaluate((element) => [getComputedStyle(element).backgroundColor, getComputedStyle(element, "::before").content])
  const atRest = await paint()
  await row.hover()
  expect(await paint()).toEqual(atRest)

  const blame = dialog.getByRole("switch", { name: "Source Control: Inline Blame" })
  await expect(blame).toBeChecked()
  await dialog.getByText("Inline Blame", { exact: false }).first().click()
  await expect(blame).not.toBeChecked()
  await dialog.getByRole("button", { name: "Reset Inline Blame" }).click()
  await expect(blame).toBeChecked()
  await expect(blame).toBeFocused()

  const servers = dialog.getByRole("group", { name: "Code Navigation: Language Servers" })
  const ask = servers.getByRole("button", { name: "Ask" })
  await expect(ask).toHaveAttribute("aria-pressed", "true")
  await servers.getByRole("button", { name: "Off" }).click()
  await expect(ask).toHaveAttribute("aria-pressed", "false")
  await dialog.getByRole("button", { name: "Reset Language Servers" }).click()
  await expect(ask).toHaveAttribute("aria-pressed", "true")
  await expect(ask).toBeFocused()
})

test("settings keeps controls and footer reachable on short desktop and mobile", async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 480 }, { width: 390, height: 667 }]) {
    await page.setViewportSize(viewport)
    await page.goto(`/?project=${rootParam}`)
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Settings", exact: true })
    const font = dialog.getByRole("spinbutton", { name: "Appearance: Font Size" })
    await font.fill("20")
    const categories = dialog.getByRole("navigation", { name: "Settings categories" })
    await categories.getByRole("button", { name: "Code Navigation" }).click()
    const servers = dialog.getByRole("group", { name: "Code Navigation: Language Servers" })
    await servers.scrollIntoViewIfNeeded()
    await expect(servers).toBeInViewport()
    const reset = dialog.getByRole("button", { name: "Reset all", exact: true })
    await expect(reset).toBeInViewport()
    await reset.click()
    await expect(dialog.getByRole("searchbox")).toBeFocused()
    await dialog.getByRole("button", { name: "Close settings" }).click()
  }
})
