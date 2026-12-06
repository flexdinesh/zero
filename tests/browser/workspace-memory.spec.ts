import { expect, test } from "@playwright/test"

import { endsWith, fixtureRoot, projectParam, rootParam } from "./fixture-root.ts"

test("folder expansion survives reloads and stays independent per project", async ({ browser, baseURL, context, page: firstPage }) => {
  // Six Vite dev loads, each over 300 modules, can pass 30 s on a cold server.
  test.slow()
  let tree = firstPage.getByRole("complementary", { name: "Files" })
  await firstPage.goto(`/?project=${rootParam}`)
  await tree.getByRole("treeitem", { name: "config", exact: true }).click()
  await expect(tree.getByRole("treeitem", { name: "settings.json" })).toBeVisible()
  await firstPage.reload()
  await expect(tree.getByRole("treeitem", { name: "config", exact: true })).toHaveAttribute("aria-expanded", "true")
  await expect(tree.getByRole("treeitem", { name: "guides", exact: true })).toHaveAttribute("aria-expanded", "false")

  await firstPage.goto(`/?project=${projectParam("reference")}`)
  await tree.getByRole("treeitem", { name: "topics", exact: true }).click()
  await expect(tree.getByRole("treeitem", { name: "search.md" })).toBeVisible()

  // Each Vite dev load fetches over 300 modules, and Chromium stalls a
  // renderer's requests after a few such loads; a new tab can share the
  // renderer. Continue in a new context, with its own renderer, seeded with
  // this one's localStorage, where the expansion is remembered.
  const storageState = await context.storageState()
  await firstPage.close()
  const fresh = await browser.newContext({ baseURL, storageState })
  try {
    const page = await fresh.newPage()
    tree = page.getByRole("complementary", { name: "Files" })
    await page.goto(`/?project=${rootParam}`)
    await expect(tree.getByRole("treeitem", { name: "config", exact: true })).toHaveAttribute("aria-expanded", "true")
    await tree.getByRole("button", { name: "Collapse all folders" }).click()
    await page.reload()
    await expect(tree.getByRole("button", { name: "Expand all folders" })).toBeVisible()
    await expect(tree.getByRole("treeitem", { name: "config", exact: true })).toHaveAttribute("aria-expanded", "false")
    await page.goto(`/?project=${projectParam("reference")}`)
    await expect(tree.getByRole("treeitem", { name: "topics", exact: true })).toHaveAttribute("aria-expanded", "true")
  } finally {
    await fresh.close()
  }
})

test("restoring tabs never writes an empty workspace before navigation finishes", async ({ page }) => {
  await page.goto(`/?project=${rootParam}`)
  // Seed only after the first visit remembers Welcome; that write would
  // otherwise replace the seeded tabs.
  await page.waitForFunction((project) => {
    const memory: unknown = JSON.parse(window.localStorage.getItem("zero-workspaces-v2") ?? "{}")
    if (typeof memory !== "object" || memory === null || !("projects" in memory)) return false
    const projects = memory.projects
    return typeof projects === "object" && projects !== null && project in projects
  }, fixtureRoot)
  await page.evaluate((project) => {
    window.localStorage.setItem("zero-workspaces-v2", JSON.stringify({ last: {}, projects: {
      [project]: { tabs: ["README.md", "config/settings.json", "removed.md"], active: "config/settings.json", expanded: ["config/", "removed/", "../outside/", "README.md"] },
    } }))
  }, fixtureRoot)
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === "zero-workspaces-v2") {
        const writes: unknown = JSON.parse(document.documentElement.dataset.workspaceWrites ?? "[]")
        document.documentElement.dataset.workspaceWrites = JSON.stringify([...(Array.isArray(writes) ? writes : []), JSON.parse(value)])
      }
      original.call(this, key, value)
    }
  })
  // The first visit routed Welcome; land on the project home again.
  await page.goto(`/?project=${rootParam}`)
  await expect(page).toHaveURL(endsWith(`/view?project=${rootParam}&path=config%2Fsettings.json`))
  const tabs = page.getByRole("tablist", { name: "Open documents" })
  await expect(tabs.getByRole("tab")).toHaveCount(2)
  await expect(tabs.getByRole("tab", { name: "settings.json" })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("treeitem", { name: "config", exact: true })).toHaveAttribute("aria-expanded", "true")
  const writes: unknown = await page.evaluate(() => JSON.parse(document.documentElement.dataset.workspaceWrites ?? "[]"))
  expect(writes).toEqual(expect.arrayContaining([expect.objectContaining({ projects: expect.objectContaining({
    [fixtureRoot]: { tabs: ["README.md", "config/settings.json"], active: "config/settings.json", expanded: ["config/"] },
  }) })]))
  expect(writes).not.toEqual(expect.arrayContaining([expect.objectContaining({ projects: expect.objectContaining({
    [fixtureRoot]: expect.objectContaining({ tabs: [] }),
  }) })]))
})
