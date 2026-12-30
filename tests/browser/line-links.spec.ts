import { expect, test, type Page } from "@playwright/test"
import { fixtureRoot, rootParam } from "./fixture-root.ts"
import { grantClipboard, readClipboard } from "./clipboard.ts"

test.beforeEach(async ({ page }) => {
  await grantClipboard(page)
})

test("line numbers select lines and ranges, update the URL, and copy path:line", async ({ page }) => {
  let pageRequests = 0
  page.on("request", (request) => { if (request.url().includes("/api/page")) pageRequests++ })
  await page.goto("/view?path=code%2Fmain.go")
  const source = page.getByRole("textbox", { name: "Go source" })
  const line = (number: number) => source.locator(`[data-line="${number}"]`)
  const gutter = (number: number) => line(number).locator(".source-document-line-number")
  await expect(line(1)).toBeVisible()
  const requestsBefore = pageRequests

  await gutter(4).click()
  await expect(page).toHaveURL(/#L4$/)
  await expect(line(4)).toHaveClass(/selected/)
  await expect(source.locator(".selected")).toHaveCount(1)
  await expect(page.locator(".status-lines")).toHaveText("Ln 4")
  const copyLine = page.getByRole("button", { name: "Copy code/main.go:4" })
  await copyLine.click()
  await expect(line(4).getByRole("status")).toHaveText("Copied")
  await expect.poll(() => readClipboard(page)).toBe("code/main.go:4")

  await gutter(6).click({ modifiers: ["Shift"] })
  await expect(page).toHaveURL(/#L4-L6$/)
  await expect(source.locator(".selected")).toHaveCount(3)
  await expect(page.locator(".status-lines")).toHaveText("Ln 4–6")
  await page.getByRole("button", { name: "Copy code/main.go:4-6" }).click()
  await expect.poll(() => readClipboard(page)).toBe("code/main.go:4-6")
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("")

  // Shift extends from the anchor line, in either direction.
  await gutter(2).click({ modifiers: ["Shift"] })
  await expect(page).toHaveURL(/#L2-L4$/)

  await source.press("Escape")
  await expect(page).not.toHaveURL(/#/)
  await expect(source.locator(".selected")).toHaveCount(0)
  await expect(page.locator(".status-lines")).toHaveCount(0)
  // Selection changes only the fragment; the document is not fetched again.
  expect(pageRequests).toBe(requestsBefore)
})

test("dragging across line numbers previews a range and commits it on release", async ({ page }) => {
  await page.goto("/view?path=code%2Fmain.go")
  const source = page.getByRole("textbox", { name: "Go source" })
  const gutter = (number: number) => source.locator(`[data-line="${number}"] .source-document-line-number`)
  await expect(gutter(1)).toBeVisible()

  const center = async (number: number) => {
    const box = await gutter(number).boundingBox()
    if (!box) throw new Error(`line ${number} has no box`)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const from = await center(6)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (const number of [5, 4, 3]) {
    const point = await center(number)
    await page.mouse.move(point.x, point.y, { steps: 3 })
  }
  // The range previews during the drag without touching the URL.
  await expect(source.locator(".selected")).toHaveCount(4)
  await expect(page).not.toHaveURL(/#/)
  // Moving over code text keeps extending by row.
  const code = await source.locator('[data-line="2"] .source-document-line-content').boundingBox()
  if (!code) throw new Error("line 2 has no box")
  await page.mouse.move(code.x + 40, code.y + code.height / 2, { steps: 3 })
  await page.mouse.up()
  await expect(page).toHaveURL(/#L2-L6$/)
  await expect(source.locator(".selected")).toHaveCount(5)
  await expect(page.getByRole("button", { name: "Copy code/main.go:2-6" })).toBeVisible()
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("")
  await expect(source).toBeFocused()
})

const findToken = "uniqueOffscreenSourceToken"

async function mockLongSource(page: Page) {
  const source = Array.from({ length: 300 }, (_, index) => index === 239 ? findToken : `line ${index + 1}`).join("\n") + "\n"
  const type = {
    id: "text", label: "Plain text", extensions: [".txt"], filenames: [], language: "plaintext",
    previewKind: "", previewLabel: "", defaultMode: "source", formattable: false,
  }
  await page.route(`**/api/page?project=${rootParam}&path=long.txt`, (route) => route.fulfill({ json: {
    content: "", source, highlightDisabled: false, empty: false, error: "", fileCount: 1, fileSize: source.length,
    hasFile: true, roots: ["/example"], sessionKey: "/example", viewOnly: false, repository: "", identity: "", projectKind: "folder", branch: "", worktrees: 0, project: fixtureRoot, projectUnavailable: false, broad: false, rootName: "example",
    selected: "long.txt", warnings: [], previewError: "", documentType: type,
    navigationSupported: false, binary: false, tooLarge: false, previewDisabled: false, searchExcluded: false, at: "",
    editable: false, editBlocked: "", revision: "",
    tree: [{ name: "long.txt", path: "long.txt", fileType: "text", isDir: false, open: false, selected: true, children: [] }],
  } }))
}

test("a line anchor scrolls its line into view and clamps to the document", async ({ page }) => {
  await mockLongSource(page)
  await page.goto("/view?path=long.txt#L240-L999")
  const text = page.getByRole("textbox", { name: "Plain text source" })
  await expect(text.locator('[data-line="240"]')).toHaveClass(/selected/)
  await expect(text.locator('[data-line="240"]')).toBeInViewport()
  await expect(text.locator(".selected")).toHaveCount(61)
  await expect(page.locator(".status-lines")).toHaveText("Ln 240–300")
})

test("Chromium Find matches a unique offscreen Source token", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Uses Chromium's window.find")
  await mockLongSource(page)
  await page.goto("/view?path=long.txt")
  const source = page.getByRole("textbox", { name: "Plain text source" })
  await expect(source.getByText("line 1", { exact: true })).toBeInViewport()
  const match = source.getByText(findToken, { exact: true })
  await expect(match).not.toBeInViewport()

  const found = await match.evaluate((element, token) => {
    if (!("find" in window) || typeof window.find !== "function") throw new Error("Chromium window.find is unavailable")
    if (window.find(token) !== true) return false
    const selection = window.getSelection()
    return selection?.toString() === token && element.contains(selection.anchorNode)
  }, findToken)
  expect(found).toBe(true)
})
