import { execFileSync } from "node:child_process"
import { appendFileSync, chmodSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"

import { expect, type Page } from "@playwright/test"

import { test } from "./live-test.ts"

// Committing (decision 0209): checkboxes are git's index, and the composer
// commits what is staged. Every case runs against a real server and
// repository, and reads the result back with git.

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: root, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } }).trimEnd()
}

function prepare(root: string) {
  git(root, "config", "user.name", "Zero Test")
  git(root, "config", "user.email", "zero@example.com")
  git(root, "config", "commit.gpgsign", "false")
  // git refuses to amend a commit that changes nothing.
  writeFileSync(path.join(root, "docs/base.md"), "# Base\n")
  git(root, "add", "--all")
  git(root, "commit", "--quiet", "-m", "base")
  appendFileSync(path.join(root, "docs/guide.md"), "More.\n")
  writeFileSync(path.join(root, "docs/fresh.md"), "# Fresh\n")
}

function hook(root: string, script: string) {
  const file = path.join(root, ".git/hooks/pre-commit")
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
}

const pane = (page: Page) => page.getByRole("region", { name: "Uncommitted", exact: true })
const message = (page: Page) => pane(page).getByRole("textbox", { name: "Commit message" })
const box = (page: Page, file: string) => pane(page).getByRole("checkbox", { name: `Stage ${file}`, exact: true })
const row = (page: Page, file: string) => pane(page).getByRole("option", { name: new RegExp(`^${file.replace(".", "\\.")}, `) })
const commitButton = (page: Page) => pane(page).getByRole("button", { name: /^(Commit|Commit \d+ Files?|Amend Last Commit|Committing…)$/ })

async function open(page: Page, origin: string, root: string, query = "") {
  await page.goto(`${origin}/view?project=${encodeURIComponent(root)}${query}`)
  await page.getByRole("button", { name: /^Source Control/ }).click()
  await expect(message(page)).toBeVisible()
}

test("staging one file and committing leaves the rest, and Undo brings it back staged", async ({ page, live }) => {
  prepare(live.root)
  await open(page, live.origin, live.root)
  await expect(commitButton(page)).toHaveText("Commit")
  await expect(commitButton(page)).toBeDisabled()

  await box(page, "docs/fresh.md").click()
  await expect(box(page, "docs/fresh.md")).toBeChecked()
  await expect.poll(() => git(live.root, "diff", "--cached", "--name-only")).toBe("docs/fresh.md")
  await expect(commitButton(page)).toHaveText("Commit 1 File")
  await expect(commitButton(page), "a commit needs a message").toBeDisabled()

  await message(page).fill("docs: add fresh\n\n# a heading, kept")
  await message(page).press("ControlOrMeta+Enter")
  const done = pane(page).getByRole("status").filter({ hasText: "docs: add fresh" })
  // HEAD is the new commit only once the commit is done.
  await expect(done).toBeVisible()
  await expect(done).toContainText(git(live.root, "rev-parse", "HEAD").slice(0, 7))
  await expect(message(page)).toHaveValue("")
  await expect(row(page, "docs/fresh.md")).toHaveCount(0)
  await expect(row(page, "docs/guide.md")).toBeVisible()
  expect(git(live.root, "log", "-1", "--format=%B").trim()).toBe("docs: add fresh\n\n# a heading, kept")
  expect(git(live.root, "show", "--name-only", "--format=")).toBe("docs/fresh.md")

  await done.getByRole("button", { name: "Undo" }).click()
  await expect(message(page)).toHaveValue("docs: add fresh\n\n# a heading, kept")
  await expect(box(page, "docs/fresh.md")).toBeChecked()
  expect(git(live.root, "log", "-1", "--format=%s")).toBe("base")
  expect(git(live.root, "status", "--porcelain")).toBe(" M docs/guide.md\nA  docs/fresh.md".split("\n").toSorted((a, b) => a.slice(3).localeCompare(b.slice(3))).join("\n"))
})

test("S stages from the list and the review, and Stage All takes new files", async ({ page, live }) => {
  prepare(live.root)
  await open(page, live.origin, live.root, "&review=working")
  await row(page, "docs/guide.md").focus()
  await page.keyboard.press("s")
  await expect(box(page, "docs/guide.md")).toBeChecked()
  await expect(row(page, "docs/guide.md")).toHaveAccessibleName(/, staged$/)
  await page.keyboard.press("s")
  await expect(box(page, "docs/guide.md")).not.toBeChecked()

  const review = page.getByRole("main").locator('[data-review-path="docs/fresh.md"]')
  await row(page, "docs/fresh.md").click()
  await page.getByRole("main").focus()
  await page.keyboard.press("s")
  await expect(review.getByRole("checkbox", { name: "Stage docs/fresh.md" })).toBeChecked()
  await expect(box(page, "docs/fresh.md")).toBeChecked()
  await review.getByRole("checkbox").click()
  await expect(box(page, "docs/fresh.md")).not.toBeChecked()

  await pane(page).getByRole("region", { name: "Commit" }).getByRole("button", { name: "Stage All" }).click()
  await expect(commitButton(page)).toHaveText("Commit 2 Files")
  await expect.poll(() => git(live.root, "diff", "--cached", "--name-only")).toBe("docs/fresh.md\ndocs/guide.md")
  await pane(page).getByRole("button", { name: "Unstage All" }).click()
  await expect.poll(() => git(live.root, "diff", "--cached", "--name-only")).toBe("")
})

test("a file edited after staging is marked, and only its staged text is committed", async ({ page, live }) => {
  prepare(live.root)
  await open(page, live.origin, live.root)
  await box(page, "docs/guide.md").click()
  await expect(box(page, "docs/guide.md")).toBeChecked()
  appendFileSync(path.join(live.root, "docs/guide.md"), "Later.\n")
  await expect(box(page, "docs/guide.md")).toHaveAttribute("aria-checked", "mixed")
  await expect(row(page, "docs/guide.md")).toContainText("changed")
  await message(page).fill("docs: more")
  await commitButton(page).click()
  await expect(message(page)).toHaveValue("")
  expect(git(live.root, "show", "HEAD:docs/guide.md")).toMatch(/More\.$/)
  await expect(box(page, "docs/guide.md")).not.toBeChecked()
})

test("a tree folder stages everything below it", async ({ page, live }) => {
  prepare(live.root)
  await open(page, live.origin, live.root)
  await pane(page).getByRole("button", { name: "View as Tree" }).click()
  await expect(pane(page).getByRole("treeitem", { name: "fresh.md", exact: true })).toBeVisible()
  await box(page, "docs/fresh.md").click()
  await expect(box(page, "docs")).toHaveAttribute("aria-checked", "mixed")
  await box(page, "docs").click()
  await expect(box(page, "docs")).toBeChecked()
  await expect.poll(() => git(live.root, "diff", "--cached", "--name-only")).toBe("docs/fresh.md\ndocs/guide.md")

  const folder = pane(page).getByRole("treeitem", { name: "docs", exact: true })
  await folder.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(folder).toHaveAttribute("aria-expanded", "false")
  await expect(pane(page).getByRole("treeitem")).toHaveCount(1)
  await page.keyboard.press("s")
  await expect(box(page, "docs")).not.toBeChecked()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("ArrowRight")
  await expect(pane(page).getByRole("treeitem", { name: "fresh.md", exact: true })).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(folder).toBeFocused()
})

test("a failing hook shows its output and keeps the message and staging", async ({ page, live }) => {
  prepare(live.root)
  hook(live.root, 'for i in 1 2 3 4 5 6 7 8; do echo "lint $i"; done\nexit 1')
  await open(page, live.origin, live.root)
  await box(page, "docs/fresh.md").click()
  await message(page).fill("docs: fresh")
  await expect(commitButton(page)).toBeEnabled()
  await commitButton(page).click()
  const failure = pane(page).getByRole("alert")
  await expect(failure).toContainText("Commit failed")
  await expect(failure).toContainText("lint 8")
  await expect(failure).not.toContainText("lint 1")
  await failure.getByRole("button", { name: "Full Output" }).click()
  const output = page.getByRole("dialog", { name: "Commit Output" })
  await expect(output).toContainText("lint 1")
  await page.keyboard.press("Escape")
  await expect(output).toBeHidden()
  await expect(message(page)).toHaveValue("docs: fresh")
  await expect(box(page, "docs/fresh.md")).toBeChecked()
  expect(git(live.root, "log", "-1", "--format=%s")).toBe("base")

  rmSync(path.join(live.root, ".git/hooks/pre-commit"))
  await commitButton(page).click()
  await expect(failure).toHaveCount(0)
  await expect.poll(() => git(live.root, "log", "-1", "--format=%s")).toBe("docs: fresh")
})

test("a slow commit can be cancelled", async ({ page, live }) => {
  prepare(live.root)
  hook(live.root, "sleep 60")
  await open(page, live.origin, live.root)
  await box(page, "docs/fresh.md").click()
  await message(page).fill("docs: fresh")
  await message(page).press("ControlOrMeta+Enter")
  await expect(commitButton(page)).toHaveText("Committing…")
  await expect(message(page)).not.toBeEditable()
  await pane(page).getByRole("button", { name: "Cancel" }).click()
  await expect(pane(page).getByText("Commit cancelled. Files stay staged.")).toBeVisible()
  await expect(message(page)).toHaveValue("docs: fresh")
  await expect(commitButton(page)).toHaveText("Commit 1 File")
  expect(git(live.root, "log", "-1", "--format=%s")).toBe("base")
})

test("amend changes the last message alone, signs off, and the draft survives a reload", async ({ page, live }) => {
  prepare(live.root)
  await open(page, live.origin, live.root)
  await message(page).fill("half a thought")
  await page.reload()
  await expect(message(page)).toHaveValue("half a thought")
  await message(page).fill("")

  const choose = async (name: string) => {
    await pane(page).getByRole("button", { name: "Commit options" }).click()
    await page.getByRole("menuitemcheckbox", { name }).click()
  }
  await choose("Amend Last Commit")
  await expect(message(page)).toHaveValue("base")
  await choose("Add Signed-off-by")
  await message(page).fill("base, reworded")
  await expect(commitButton(page)).toHaveText("Amend Last Commit")
  await commitButton(page).click()
  await expect(message(page)).toHaveValue("")
  expect(git(live.root, "log", "--format=%B").trim()).toContain("base, reworded\n\nSigned-off-by: Zero Test <zero@example.com>")
  await expect(commitButton(page)).toHaveText("Commit")
})

test("a checkout with a merge in progress says so and stages nothing", async ({ page, live }) => {
  prepare(live.root)
  writeFileSync(path.join(live.root, ".git/MERGE_HEAD"), `${git(live.root, "rev-parse", "HEAD")}\n`)
  await page.goto(`${live.origin}/view?project=${encodeURIComponent(live.root)}`)
  await page.getByRole("button", { name: /^Source Control/ }).click()
  await expect(pane(page).getByText("Finish it in a terminal, then commit here.")).toBeVisible()
  await expect(message(page)).toHaveCount(0)
  await expect(box(page, "docs/fresh.md")).toHaveAttribute("aria-disabled", "true")
  await box(page, "docs/fresh.md").click({ force: true })
  expect(git(live.root, "diff", "--cached", "--name-only")).toBe("")
})
