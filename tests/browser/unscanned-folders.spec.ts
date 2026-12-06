import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { expect, type Page } from "@playwright/test"

import { test as liveTest } from "./live-test.ts"

// Decision 0206: a project's scan stops at its entry budget and leaves the
// rest of its folders unread until opened. A budget of 4 reads this
// fixture's top level only: apps and docs are not scanned, and build,
// gitignored, is unread but never counted.
const test = liveTest.extend({
  seed: async ({}, use) => {
    const root = mkdtempSync(path.join(process.env.ZERO_BROWSER_LIVE_ROOT ?? tmpdir(), "unscanned-seed-"))
    const write = (relative: string, text: string) => {
      mkdirSync(path.dirname(path.join(root, relative)), { recursive: true })
      writeFileSync(path.join(root, relative), text)
    }
    write(".gitignore", "build/\n")
    write("README.md", "# Readme\n")
    write("apps/README.md", "# Apps\n")
    write("apps/web/index.md", "# Web\n")
    write("apps/web/src/deep.md", "# Deep\n\nneedle in apps\n")
    write("build/out.md", "# Out\n")
    write("docs/guide.md", "# Guide\n\nneedle in docs\n")
    try {
      await use(root)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  },
})

test.use({ treeBudget: 4 })

const notScanned = "Not scanned yet. Open to scan."

function explorer(page: Page) {
  return page.getByRole("complementary", { name: "Files" })
}

function folder(page: Page, name: string) {
  return explorer(page).getByRole("treeitem", { name })
}

function fileCount(page: Page) {
  return page.locator(".status-file-count")
}

async function open(page: Page, origin: string, root: string) {
  await page.goto(`${origin}/?project=${encodeURIComponent(root)}`)
  await expect(folder(page, "apps")).toBeVisible()
}

test("a folder the scan left unread says so and loads when opened", async ({ page, live }) => {
  await open(page, live.origin, live.root)
  await expect(folder(page, "apps").locator(`[title="${notScanned}"]`)).toHaveText("…")
  await expect(folder(page, "docs").locator(`[title="${notScanned}"]`)).toHaveText("…")
  await expect(fileCount(page)).toContainText("· 2 not scanned")

  await folder(page, "apps").click()
  await expect(explorer(page).getByRole("treeitem", { name: "web" })).toBeVisible()
  await expect(folder(page, "apps").locator(`[title="${notScanned}"]`)).toHaveCount(0)
  await expect(fileCount(page)).toContainText("· 1 not scanned")
  await explorer(page).getByRole("treeitem", { name: "web" }).click()
  await expect(explorer(page).getByRole("treeitem", { name: "index.md" })).toBeVisible()

  // Opened folders stay read: a reload restores them expanded.
  await page.reload()
  await expect(explorer(page).getByRole("treeitem", { name: "index.md" })).toBeVisible()
})

test("a gitignored folder loads when opened but never counts as not scanned", async ({ page, live }) => {
  await open(page, live.origin, live.root)
  await expect(folder(page, "build").locator(`[title="${notScanned}"]`)).toHaveText("…")
  await expect(fileCount(page)).toContainText("· 2 not scanned")
  await folder(page, "build").click()
  await expect(explorer(page).getByRole("treeitem", { name: "out.md" })).toBeVisible()
  await expect(fileCount(page)).toContainText("· 2 not scanned")
})

test("the status bar explains the count, and Scan all scans the rest", async ({ page, live }) => {
  await open(page, live.origin, live.root)
  const count = fileCount(page)
  await count.getByText(/not scanned/).click()
  const popover = page.locator(".status-unscanned-panel")
  await expect(popover).toContainText("Zero stopped scanning at 4 entries to stay fast. Open a folder in the Explorer to scan it, or scan everything now.")
  await popover.getByRole("button", { name: "Scan all" }).click()
  await expect(count).not.toContainText("not scanned")
  await expect(folder(page, "apps").locator(`[title="${notScanned}"]`)).toHaveCount(0)
  // Gitignored folders still wait to be opened.
  await expect(folder(page, "build").locator(`[title="${notScanned}"]`)).toHaveText("…")

  // This browser remembers: a reload scans everything again.
  await page.reload()
  await expect(folder(page, "apps")).toBeVisible()
  await expect(fileCount(page)).not.toContainText("not scanned")
})

test("Quick Open finds files in scanned folders and offers Scan all", async ({ page, live }) => {
  await open(page, live.origin, live.root)
  await page.keyboard.press("ControlOrMeta+p")
  const quickOpen = page.getByRole("dialog").filter({ has: page.getByRole("combobox", { name: "Go to file" }) })
  await expect(quickOpen.getByRole("status")).toContainText(/^Type to search \d+ files? · 2 folders not scanned$/)
  await quickOpen.getByRole("combobox", { name: "Go to file" }).fill("deep")
  await expect(quickOpen.getByRole("status")).toHaveText("No matching files in scanned folders")
  await quickOpen.getByRole("button", { name: "Scan all" }).click()
  await expect(quickOpen.getByRole("option", { name: /^deep\.md/ })).toBeVisible()
  await expect(quickOpen.getByRole("button", { name: "Scan all" })).toHaveCount(0)
})

test("Search covers scanned folders, names those its scope points into, and offers Scan all", async ({ page, live }) => {
  await open(page, live.origin, live.root)
  await page.keyboard.press("ControlOrMeta+Shift+f")
  const search = page.getByRole("region", { name: "Search", exact: true })
  await expect(search.getByText("Search covers scanned folders only. 2 folders not scanned.")).toBeVisible()
  await search.getByRole("textbox", { name: "Search" }).fill("needle")
  await expect(search.getByText("No results found", { exact: false })).toBeVisible()
  await expect(search.getByText("Search covers scanned folders only. 2 folders not scanned.")).toBeVisible()

  await search.getByRole("button", { name: "Toggle Search Details" }).click()
  await search.getByRole("textbox", { name: "files to include" }).fill("apps/web/**")
  await expect(search.locator(".search-unscanned")).toHaveText("apps is not scanned. Scan all")

  await search.getByRole("button", { name: "Scan all" }).click()
  const results = page.getByRole("tree", { name: "Search results" })
  await expect(results.getByRole("treeitem").filter({ hasText: "deep.md" })).toBeVisible()
  await expect(search.locator(".search-unscanned")).toHaveCount(0)
})

test("a file in a folder not scanned yet opens by link, shows in the Explorer, and keeps its tab", async ({ page, live }) => {
  await page.goto(`${live.origin}/view?project=${encodeURIComponent(live.root)}&path=${encodeURIComponent("apps/web/src/deep.md")}`)
  await expect(page.getByRole("tab", { name: "deep.md" })).toHaveAttribute("aria-selected", "true")
  await expect(page.locator("main")).toContainText("needle in apps")
  // The file's folders read and open, so the Explorer shows it.
  await expect(explorer(page).getByRole("treeitem", { name: "deep.md" })).toBeVisible()
  await expect(folder(page, "apps").locator(`[title="${notScanned}"]`)).toHaveCount(0)
  await expect(folder(page, "docs").locator(`[title="${notScanned}"]`)).toHaveText("…")

  // A reload restores the tab.
  await page.goto(`${live.origin}/?project=${encodeURIComponent(live.root)}`)
  await expect(page.getByRole("tab", { name: "deep.md" })).toBeVisible()
})
