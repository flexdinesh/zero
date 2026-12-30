import { execFileSync } from "node:child_process"
import { existsSync, writeFileSync } from "node:fs"
import path from "node:path"

import { expect } from "@playwright/test"

import { gitFixtureRoot } from "./git-fixture.ts"
import { test } from "./live-test.ts"

// `zero browser --host` has no authentication, so it is view only (decision
// 0218): the page shows what is there and offers no control that would fail.
test.skip(() => !existsSync(path.join(gitFixtureRoot, ".git")), "git is not installed")
test.use({ seed: gitFixtureRoot, host: "0.0.0.0" })

test("a view only server shows threads and walkthroughs and offers no writes", async ({ page, request, live }) => {
  test.setTimeout(60_000)
  const binary = process.env.ZERO_BROWSER_BINARY ?? ""
  const directory = path.dirname(live.root)
  const zero = (...args: string[]) => execFileSync(binary, args, {
    cwd: live.root, encoding: "utf8", env: { ...process.env, XDG_CACHE_HOME: path.join(directory, "cache") },
  })
  // The owner's agent writes through the CLI, which needs no server.
  zero("feedback", "comment", "--project", live.root, "--path", "src/app.ts", "--lines", "1", "-m", "Name the answer.")
  const tour = path.join(directory, "tour.json")
  writeFileSync(tour, JSON.stringify({ project: live.root, id: "tour", title: "Tour", steps: [{ title: "One", body: "Read this." }] }))
  zero("walkthrough", "publish", tour, "--no-open")

  const project = encodeURIComponent(live.root)
  const refused = await request.post(`${live.origin}/api/feedback-threads`, { data: { project: live.root } })
  expect(refused.status()).toBe(403)
  expect(await refused.json()).toEqual({ error: "This server shares files without authentication, so it is view only.", code: "readOnly" })

  await page.goto(`${live.origin}/view?project=${project}&path=src%2Fapp.ts`)
  const code = page.getByRole("textbox", { name: "TypeScript source" })
  const thread = page.getByRole("region", { name: "Thread 1: Open, src/app.ts:1" })
  await expect(thread).toContainText("Name the answer.")
  await expect(thread.getByRole("textbox")).toHaveCount(0)
  await expect(thread.getByRole("button", { name: "Resolve" })).toHaveCount(0)
  await expect(thread.getByRole("button", { name: "More Thread Actions" })).toHaveCount(0)

  // Neither the gutter nor C starts a comment.
  await page.goto(`${live.origin}/view?project=${project}&path=src%2Fapp.ts#L3`)
  await expect(code.locator('[data-line="3"]')).toHaveClass(/selected/)
  await expect(page.getByRole("button", { name: "Comment on Lines" })).toHaveCount(0)
  await code.focus()
  await page.keyboard.press("c")
  await expect(page.getByRole("textbox", { name: /^Comment on/ })).toHaveCount(0)

  // Navigation says why it does not run, and asks for no trust.
  await expect(page.getByText("LSP unavailable", { exact: true })).toBeVisible()
  await page.keyboard.press("ControlOrMeta+Shift+P")
  const palette = page.getByRole("dialog", { name: "Command palette" })
  await palette.getByRole("combobox", { name: "Command" }).fill("Go to Definition")
  await palette.getByRole("option", { name: "Navigation: Go to Definition, F12", exact: true }).click()
  await expect(page.getByRole("dialog").getByRole("status")).toHaveText("This server shares files without authentication, so it runs no language servers.")
  await page.keyboard.press("Escape")

  await page.getByRole("button", { name: /^Feedback/ }).click()
  await page.getByRole("button", { name: "More Feedback Actions" }).click()
  await expect(page.getByRole("menuitem", { name: "Copy as Markdown" })).toBeVisible()
  await expect(page.getByRole("menuitem", { name: "Delete feedback" })).toHaveCount(0)
  await page.keyboard.press("Escape")

  await page.goto(`${live.origin}/view?project=${project}&review=working#f=src/app.ts`)
  const file = page.getByRole("main").getByRole("region", { name: "src/app.ts", exact: true })
  await expect(file.locator(".diff-view")).toBeVisible({ timeout: 20_000 })
  await expect(file.getByRole("button", { name: "Comment on File" })).toHaveCount(0)

  await page.goto(`${live.origin}/view?project=${project}&wt=tour`)
  await expect(page.getByRole("option", { name: /^Step 1 of 1: One/ })).toBeVisible()
  await expect(page.getByRole("button", { name: "Delete Walkthrough" })).toHaveCount(0)
})
