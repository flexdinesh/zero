import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

import { expect, type Page } from "@playwright/test"

import { test } from "./live-test.ts"

// Editing (decision 0196): Edit mode swaps Source for an editor over the
// working-tree file, saves against the revision it started from, and
// answers changes on disk. Every case runs against a real server.

function editor(page: Page) {
  return page.getByRole("main").locator(".cm-content")
}

function banner(page: Page) {
  return page.getByRole("main").locator(".edit-banner")
}

async function open(page: Page, origin: string, root: string, file: string) {
  await page.goto(`${origin}/view?project=${encodeURIComponent(root)}&path=${encodeURIComponent(file)}`)
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeVisible()
}

async function edit(page: Page) {
  await page.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(page.getByText("Editing", { exact: true })).toBeVisible()
  await expect(editor(page)).toBeVisible()
}

// typeAtEnd puts the cursor at the buffer's end and types text.
async function typeAtEnd(page: Page, text: string) {
  await editor(page).click()
  await page.keyboard.press("ControlOrMeta+End")
  await page.keyboard.type(text)
}

function readText(root: string, file: string): string {
  return readFileSync(path.join(root, file), "utf8")
}

test("Edit loads the editor on demand, and Save writes the file", async ({ page, live }) => {
  const editorChunks: string[] = []
  page.on("request", (request) => { if (/\/TextEditor-[^/]*\.js$/.test(request.url())) editorChunks.push(request.url()) })
  await open(page, live.origin, live.root, "docs/guide.md")
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveAttribute("title", "Edit (E)")
  expect(editorChunks, "reading never loads the editor").toEqual([])

  await edit(page)
  expect(editorChunks).toHaveLength(1)
  await expect(page.locator(".edit-dirty")).toHaveCount(0)
  await typeAtEnd(page, "Saved from zero.\n")
  await expect(page.locator(".edit-dirty")).toBeVisible()
  await expect(page.getByRole("tab", { name: /guide\.md/ })).toHaveAccessibleName(/unsaved changes/)

  await page.keyboard.press("ControlOrMeta+s")
  await expect.poll(() => readText(live.root, "docs/guide.md")).toBe("# Guide\nSaved from zero.\n")
  await expect(page.locator(".edit-dirty")).toHaveCount(0)
  await expect(page.getByRole("tab", { name: /guide\.md/ })).not.toHaveAccessibleName(/unsaved changes/)
})

test("a CRLF file keeps its line endings", async ({ page, live }) => {
  writeFileSync(path.join(live.root, "crlf.txt"), "one\r\ntwo\r\n")
  await open(page, live.origin, live.root, "crlf.txt")
  await edit(page)
  await typeAtEnd(page, "three\n")
  await page.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => readText(live.root, "crlf.txt")).toBe("one\r\ntwo\r\nthree\r\n")
})

test("E enters Edit mode and Done returns to Source", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await page.getByRole("main").click()
  await page.keyboard.press("e")
  await expect(page.getByText("Editing", { exact: true })).toBeVisible()
  await expect(editor(page)).toBeFocused()
  // In the editor, E is text.
  await page.keyboard.press("e")
  await expect(page.locator(".edit-dirty")).toBeVisible()
  await page.keyboard.press("ControlOrMeta+z")
  await expect(page.locator(".edit-dirty")).toHaveCount(0)

  await page.getByRole("button", { name: "Done", exact: true }).click()
  await expect(page.getByText("Editing", { exact: true })).toHaveCount(0)
  await expect(page.getByRole("group", { name: "Document view" }).getByRole("button", { name: "Source" })).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByRole("main").getByText("# Guide")).toBeVisible()
})

test("Done and closing the tab ask before discarding unsaved changes", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  await typeAtEnd(page, "Draft.\n")

  await page.getByRole("button", { name: "Done", exact: true }).click()
  const prompt = page.getByRole("alertdialog", { name: "Discard unsaved changes to guide.md?" })
  await expect(prompt).toBeVisible()
  await prompt.getByRole("button", { name: "Cancel" }).click()
  await expect(prompt).toBeHidden()
  await expect(page.getByText("Editing", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Close docs/guide.md (unsaved changes)" }).click()
  await expect(prompt).toBeVisible()
  await prompt.getByRole("button", { name: "Cancel" }).click()
  await expect(page.getByRole("tab", { name: /guide\.md/ })).toBeVisible()

  await page.getByRole("button", { name: "Done", exact: true }).click()
  await prompt.getByRole("button", { name: "Discard" }).click()
  await expect(page.getByText("Editing", { exact: true })).toHaveCount(0)
  expect(readText(live.root, "docs/guide.md")).toBe("# Guide\n")
})

test("a clean buffer follows the file on disk", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  writeFileSync(path.join(live.root, "docs", "guide.md"), "# Guide\nChanged elsewhere.\n")
  await expect(editor(page)).toContainText("Changed elsewhere.")
  await expect(banner(page)).toHaveCount(0)
  await expect(page.locator(".edit-dirty")).toHaveCount(0)
})

test("a dirty buffer changed on disk offers Compare and Take theirs", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  await typeAtEnd(page, "Mine.\n")
  writeFileSync(path.join(live.root, "docs", "guide.md"), "# Guide\nTheirs.\n")
  await expect(banner(page)).toContainText("Changed on disk since you started editing")
  await expect(editor(page)).toContainText("Mine.")

  await banner(page).getByRole("button", { name: "Compare" }).click()
  const compare = page.getByRole("region", { name: "Compare with disk" })
  await expect(compare.getByText("Theirs.")).toBeVisible()
  await expect(compare.getByText("Mine.")).toBeVisible()
  await compare.getByRole("button", { name: "Back to editing" }).click()
  await expect(compare).toBeHidden()
  await expect(editor(page)).toBeVisible()

  await banner(page).getByRole("button", { name: "Take theirs" }).click()
  await expect(banner(page)).toHaveCount(0)
  await expect(editor(page)).toContainText("Theirs.")
  await expect(editor(page)).not.toContainText("Mine.")
  await expect(page.locator(".edit-dirty")).toHaveCount(0)
})

test("Keep mine saves over a change on disk", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  await typeAtEnd(page, "Mine.\n")
  writeFileSync(path.join(live.root, "docs", "guide.md"), "# Guide\nTheirs.\n")
  await expect(banner(page)).toContainText("Changed on disk since you started editing")

  await banner(page).getByRole("button", { name: "Keep mine" }).click()
  await expect.poll(() => readText(live.root, "docs/guide.md")).toBe("# Guide\nMine.\n")
  await expect(banner(page)).toHaveCount(0)
  await expect(page.locator(".edit-dirty")).toHaveCount(0)
})

test("a dirty buffer deleted on disk saves to recreate it", async ({ page, live }) => {
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  await typeAtEnd(page, "Kept.\n")
  rmSync(path.join(live.root, "docs", "guide.md"))
  await expect(banner(page)).toContainText("Deleted on disk")
  await expect(editor(page)).toContainText("Kept.")

  await banner(page).getByRole("button", { name: "Save to recreate" }).click()
  await expect.poll(() => existsSync(path.join(live.root, "docs", "guide.md")) && readText(live.root, "docs/guide.md")).toBe("# Guide\nKept.\n")
  await expect(banner(page)).toHaveCount(0)
})

test("a file that can't be edited says why", async ({ page, live }) => {
  writeFileSync(path.join(live.root, "blob.bin"), Buffer.from([0x00, 0x01, 0x02, 0x00, 0x41]))
  await open(page, live.origin, live.root, "blob.bin")
  const button = page.getByRole("button", { name: "Edit", exact: true })
  await expect(button).toHaveAttribute("aria-disabled", "true")
  await expect(button).toHaveAttribute("title", "Binary files can't be edited")
  await page.getByRole("main").click()
  await page.keyboard.press("e")
  // Inert, not disabled: it stays focusable to tell its reason.
  await button.click({ force: true })
  await expect(page.getByText("Editing", { exact: true })).toHaveCount(0)
})

test("editing fits a phone with its toolbar in reach", async ({ page, live }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, live.origin, live.root, "docs/guide.md")
  await edit(page)
  const save = page.getByRole("button", { name: "Save", exact: true })
  const done = page.getByRole("button", { name: "Done", exact: true })
  await expect(save).toBeInViewport()
  await expect(done).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await typeAtEnd(page, "Phone.\n")
  await save.click()
  await expect.poll(() => readText(live.root, "docs/guide.md")).toBe("# Guide\nPhone.\n")
})
