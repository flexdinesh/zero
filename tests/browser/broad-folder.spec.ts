import { expect, type Page } from "@playwright/test"

import { test } from "./live-test.ts"

// Decisions 0194, 0206: a broad folder (here the server's home) reads its
// top level only; its subfolders are not scanned until opened, with no
// prompt, and its stream holds the open lease like any project.
test.use({ servedAsHome: true })

function explorer(page: Page) {
  return page.getByRole("complementary", { name: "Files" })
}

// leases records the lease each event stream asks for, in order.
function leases(page: Page): string[] {
  const seen: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname === "/api/events") seen.push(url.searchParams.get("lease") ?? "open")
  })
  return seen
}

test("a broad folder shows its top level and scans a subfolder when opened", async ({ page, live }) => {
  const streams = leases(page)
  const trees: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())
    if (url.pathname === "/api/tree") trees.push(url.search)
  })
  await page.goto(`${live.origin}/?project=${encodeURIComponent(live.root)}`)
  const files = explorer(page)
  const docs = files.getByRole("treeitem", { name: "docs" })
  await expect(files.getByRole("treeitem", { name: "long.md" })).toBeVisible()
  await expect(docs.locator('[title="Not scanned yet. Open to scan."]')).toHaveText("…")
  await expect(page.getByRole("button", { name: "Scan files" })).toHaveCount(0)
  await expect(page.getByText(/holds too many files/)).toHaveCount(0)
  await expect(page.locator(".status-file-count")).toContainText("· 1 not scanned")
  await expect.poll(() => streams.at(-1)).toBe("open")

  await docs.click()
  await expect(files.getByRole("treeitem", { name: "guide.md" })).toBeVisible()
  await expect(page.locator(".status-file-count")).not.toContainText("not scanned")
  expect(trees.some((search) => new URLSearchParams(search).get("path") === "docs")).toBe(true)
  expect(trees.every((search) => !new URLSearchParams(search).has("scan"))).toBe(true)
  expect(streams.every((lease) => lease === "open")).toBe(true)
})
