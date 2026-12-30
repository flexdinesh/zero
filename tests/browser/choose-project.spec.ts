import { expect, test, type Page } from "@playwright/test"

import { identitiesDesktop } from "./desktop-fake.ts"
import { endsWith, fixtureRoot, projectParam, rootParam } from "./fixture-root.ts"

const at = (...segments: string[]) => [fixtureRoot, ...segments].join("/")

// The mounted workspace can still be reading projects when URL assertions end.
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: "wait" }) })

// The fixture root has no repositories; present some of its folders as
// discovered projects, so a link without a project has a choice. identities
// gives a folder's repository identity (decision 0188); worktrees names one
// that has a second checkout, topics on topics-branch.
async function mockProjects(page: Page, identities: Record<string, string> = {}, worktrees = "") {
  await page.route("**/api/projects", async (route) => {
    const response = await route.fetch()
    const json: unknown = await response.json()
    if (typeof json !== "object" || json === null || !("projects" in json) || !Array.isArray(json.projects)) {
      throw new Error("unexpected projects payload")
    }
    const repo = (path: string) => ({
      id: path, name: path.split("/").at(-1), path, kind: "repo", group: "", root: fixtureRoot, branch: "main",
      repository: path.split("/").at(-1), identity: identities[path.split("/").at(-1) ?? ""] ?? "", available: true,
    })
    const listed = [repo(at("guides")), repo(at("reference"))].flatMap((project) => project.name === worktrees
      ? [{ ...project, group: project.path }, { ...repo(at("reference", "topics")), kind: "worktree", group: project.path, branch: "topics-branch", repository: worktrees }]
      : [project])
    await route.fulfill({ response, json: { ...json, projects: [json.projects[0], ...listed] } })
  })
}

// rememberedProjects lists the last project of each session in workspace
// memory.
function rememberedProjects(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const memory: unknown = JSON.parse(localStorage.getItem("zero-workspaces-v2") ?? "{}")
    if (typeof memory !== "object" || memory === null || !("last" in memory)) return []
    const last = memory.last
    if (typeof last !== "object" || last === null) return []
    return Object.values(last).filter((project): project is string => typeof project === "string")
  })
}

const chooser = (page: Page) => page.getByRole("main")
const search = (page: Page) => chooser(page).getByRole("combobox", { name: "Search projects" })
const rows = (page: Page) => chooser(page).getByRole("option")
const row = (page: Page, name: RegExp) => chooser(page).getByRole("option", { name })
const group = (page: Page, name: string) => chooser(page).getByRole("group", { name })

// A link that names no project asks which to open while there is a choice,
// and loads none until one is picked (decision 0153).
test("a link without a project asks which to open", async ({ page }) => {
  await mockProjects(page)
  await page.goto("/")
  await expect(chooser(page).getByRole("heading", { name: "Choose a project", level: 1 })).toBeVisible()
  await expect(page).toHaveTitle("Choose a project · Zero")
  await expect(page).not.toHaveURL(/project=/)
  await expect(page.getByRole("tablist", { name: "Open documents" })).toHaveCount(0)
  // A served folder's projects list under its name, the folder itself last.
  await expect(group(page, "markdown").getByRole("option")).toHaveText([/guides.*main/, /reference.*main/, /Everything in markdown/])
  await expect(group(page, "Last opened")).toHaveCount(0)
  await expect(search(page)).toBeFocused()

  // The search narrows; with nothing to match it says so.
  await search(page).fill("zzz")
  await expect(chooser(page).getByRole("status")).toHaveText("No projects match “zzz”.")

  // Picking a project opens it.
  await search(page).fill("")
  await row(page, /^guides/).click()
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("guides")}&welcome=1`))
})

test("the last opened project comes first, and Enter opens it", async ({ page }) => {
  await mockProjects(page)
  await page.goto(`/?project=${projectParam("reference")}`)
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("reference")}&welcome=1`))
  // The workspace remembers a project once its page loads, after the URL
  // settles; leaving earlier would record nothing.
  await expect.poll(() => rememberedProjects(page)).toContain(at("reference"))

  await page.goto("/")
  await expect(chooser(page).getByRole("heading", { name: "Choose a project" })).toBeVisible()
  await expect(group(page, "Last opened").getByRole("option")).toHaveText([/reference/])
  await expect(group(page, "Last opened").getByRole("option")).toHaveAttribute("aria-selected", "true")
  await expect(group(page, "markdown").getByRole("option")).toHaveText([/guides/, /reference/, /Everything in markdown/])
  await search(page).press("Enter")
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("reference")}&welcome=1`))

  // With a search, Enter opens the first match instead.
  await page.goto("/")
  await search(page).fill("gui")
  await search(page).press("Enter")
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("guides")}&welcome=1`))
})

// The keyboard walks the rows from the search field, worktrees included
// (decision 0224).
test("arrow keys move over projects and their worktrees", async ({ page }) => {
  await mockProjects(page, {}, "reference")
  await page.goto("/")
  await expect(row(page, /^guides/)).toHaveAttribute("aria-selected", "true")
  await search(page).press("ArrowUp")
  await expect(row(page, /^Everything in markdown/)).toHaveAttribute("aria-selected", "true")
  await search(page).press("ArrowUp")
  await expect(row(page, /^reference/)).toHaveAttribute("aria-selected", "true")
  await search(page).press("ArrowRight")
  await expect(row(page, /^topics-branch/)).toBeVisible()
  await search(page).press("ArrowDown")
  await search(page).press("ArrowDown")
  await expect(row(page, /^topics-branch/)).toHaveAttribute("aria-selected", "true")

  // Hiding them returns to the repository; its button shows them again.
  await search(page).press("ArrowLeft")
  await expect(row(page, /^topics-branch/)).toHaveCount(0)
  await expect(row(page, /^reference/)).toHaveAttribute("aria-selected", "true")
  await chooser(page).getByRole("button", { name: "Show reference worktrees" }).click()
  await expect(search(page)).toBeFocused()
  await row(page, /^topics-branch/).click()
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("reference", "topics")}&welcome=1`))
})

test("a link that names its project skips the choice", async ({ page }) => {
  await mockProjects(page)
  await page.goto(`/?project=${rootParam}`)
  await expect(page).toHaveURL(endsWith(`/view?project=${rootParam}&welcome=1`))
  await expect(page.getByRole("heading", { name: "Choose a project" })).toHaveCount(0)
})

// A link that names a repository identity finds its checkout on this server,
// whatever path another computer gave it (decision 0188).
const site = "github.com/me/guides"

test("a repo link opens its one checkout and drops repo from the URL", async ({ page }) => {
  await mockProjects(page, { guides: site })
  await page.goto(`/?repo=${encodeURIComponent(site)}`)
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("guides")}&welcome=1`))
})

test("a repo link keeps its target when another computer's path is not served here", async ({ page }) => {
  await mockProjects(page, { guides: site })
  await page.goto(`/view?project=${encodeURIComponent("/home/someone/guides")}&repo=${encodeURIComponent(site)}&path=getting-started.md`)
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("guides")}&path=getting-started.md`))
})

test("a repo link with several checkouts asks among them, and the pick keeps the target", async ({ page }) => {
  await mockProjects(page, { guides: site, reference: site })
  await page.goto(`/view?repo=${encodeURIComponent(site)}&path=getting-started.md`)
  await expect(chooser(page).getByRole("heading", { name: "Choose a checkout", level: 1 })).toBeVisible()
  await expect(chooser(page)).toContainText(`2 checkouts of ${site}.`)
  // Rows leave out the host GitHub identities share.
  await expect(rows(page)).toHaveText([/guides.*me\/guides/, /reference.*me\/guides/])
  await chooser(page).getByRole("button", { name: "Show all projects" }).click()
  await expect(chooser(page).getByRole("heading", { name: "Choose a project", level: 1 })).toBeVisible()
  await expect(rows(page)).toHaveCount(3)
  await row(page, /^guides/).click()
  await expect(page).toHaveURL(endsWith(`/view?project=${projectParam("guides")}&path=getting-started.md`))
})

test("a repo link with no checkout here says so and lists every project", async ({ page }) => {
  await mockProjects(page, { guides: site })
  await page.goto(`/?repo=${encodeURIComponent("github.com/none/here")}`)
  await expect(chooser(page).getByRole("heading", { name: "Choose a project", level: 1 })).toBeVisible()
  await expect(chooser(page)).toContainText("No checkout of github.com/none/here on this server.")
  await expect(rows(page)).toHaveCount(3)
})

test("with no checkout here, the desktop app offers other open connections' checkouts", async ({ page }) => {
  await mockProjects(page)
  await identitiesDesktop(page, [{ connection: "r-0123456789ab", label: "devbox", project: "/home/dev/guides" }])
  await page.goto(`/?repo=${encodeURIComponent(site)}`)
  await expect(chooser(page)).toContainText(`No checkout of ${site} on this server.`)
  await chooser(page).getByRole("button", { name: "Open in devbox" }).click()
  await expect.poll(() => page.evaluate(() => window.__identities?.calls)).toEqual([
    ["find", site], ["open", "r-0123456789ab", "/home/dev/guides"],
  ])
})

// Decision 0193: / asks at once, before projects are listed.
test("the choice paints before projects are listed", async ({ page }) => {
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  let requested = false
  await page.route("**/api/projects", async (route) => {
    requested = true
    await held
    await route.continue()
  })
  try {
    await page.goto("/")
    await expect(chooser(page).getByRole("heading", { name: "Choose a project", level: 1 })).toBeVisible()
    await expect.poll(() => requested).toBe(true)
    await expect(page.locator(".workspace-skeleton")).toHaveCount(0)
    await expect(rows(page)).toHaveCount(0)
  } finally {
    release()
  }
  await expect(row(page, /^markdown/)).toBeVisible()
})

// Serving no folder, the choice says so and offers to open one where the
// server can (decision 0193).
test("serving no folder, the choice says so", async ({ page }) => {
  for (const manageRoots of [true, false]) {
    await page.unrouteAll({ behavior: "wait" })
    await page.route("**/api/projects", async (route) => {
      const response = await route.fetch()
      const json: unknown = await response.json()
      if (typeof json !== "object" || json === null) throw new Error("unexpected projects payload")
      await route.fulfill({ response, json: { ...json, roots: [], projects: [], manageRoots } })
    })
    await page.goto("/")
    await expect(chooser(page).getByText("No folder is open.")).toBeVisible()
    await expect(search(page)).toHaveCount(0)
    await expect(chooser(page).getByRole("button", { name: "Open folder…" })).toHaveCount(manageRoots ? 1 : 0)
  }
})
