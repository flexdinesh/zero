import assert from "node:assert/strict"
import test from "node:test"

import type { ProjectsResponse } from "@zero/contracts"
import { launcherLines, launcherSections, projectListSections, shortIdentity } from "./project-list.ts"

const response: ProjectsResponse = {
  sessionKey: "/work",
  presence: false,
  manageRoots: false,
  place: "local",
  host: "",
  roots: [{ path: "/work", name: "work", isRepo: false }],
  projects: [
    { id: "/work", name: "work", path: "/work", kind: "folder", group: "", root: "/work", branch: "", repository: "", identity: "", available: true },
    { id: "/work/app", name: "app", path: "/work/app", kind: "repo", group: "/work/app", root: "/work", branch: "main", repository: "app", identity: "", available: true },
    { id: "/work/app-fix", name: "app-fix", path: "/work/app-fix", kind: "worktree", group: "/work/app", root: "/work", branch: "fix", repository: "app", identity: "", available: true },
    { id: "/work/notes", name: "notes", path: "/work/notes", kind: "repo", group: "/work/notes", root: "/work", branch: "main", repository: "notes", identity: "", available: true },
  ],
  warnings: [],
}

test("sections group repositories, carry several worktrees for expansion, and drop Browse", () => {
  const sections = projectListSections(response, [], "/work/app-fix", "")
  const rows = sections.flatMap((section) => section.rows)
  assert.equal(rows.length, 3)
  assert.deepEqual(new Set(rows.map((entry) => entry.row.name)), new Set(["work", "app", "notes"]))
  const app = rows.find((entry) => entry.row.name === "app")
  assert.equal(app?.row.current, true)
  assert.equal(app?.worktrees.length, 2)
  assert.equal(app?.worktrees.find((member) => member.name === "main")?.current, false)
  assert.equal(app?.worktrees.find((member) => member.name === "fix")?.current, true)
  assert.deepEqual(rows.find((entry) => entry.row.name === "notes")?.worktrees, [])
})

test("a query flattens projects into ranked matches without expansion", () => {
  const sections = projectListSections(response, [], "/work", "fix")
  assert.deepEqual(sections.map((section) => section.rows.map((entry) => [entry.row.name, entry.worktrees.length])), [[["fix", 0]]])
  assert.deepEqual(projectListSections(response, [], "/work", "zzz"), [])
})

const shown = (sections: ReturnType<typeof launcherSections>) => sections.map((section) => [section.title, section.rows.map((entry) => entry.label)])

test("the launcher groups a folder's projects under its name, the folder itself last", () => {
  assert.deepEqual(shown(launcherSections(response, [], "", "")), [["work", ["app", "notes", "Everything in work"]]])
})

test("the launcher lists the last opened project first, a worktree under its repository's name", () => {
  const [first, ...rest] = launcherSections(response, [], "/work/app-fix", "")
  assert.equal(first?.last, true)
  assert.deepEqual(first?.rows.map((entry) => [entry.label, entry.row.branch, entry.row.id]), [["app", "fix", "/work/app-fix"]])
  // It keeps its place among its folder's projects too.
  assert.deepEqual(shown(rest), [["work", ["app", "notes", "Everything in work"]]])
  // A project no longer listed is not offered.
  assert.equal(launcherSections(response, [], "/gone", "").some((section) => section.last), false)
})

test("folders that hold nothing else share one group", () => {
  const several: ProjectsResponse = {
    ...response,
    roots: [...response.roots, { path: "/dotfiles", name: "dotfiles", isRepo: true }, { path: "/scratch", name: "scratch", isRepo: false }],
    projects: [
      ...response.projects,
      { id: "/dotfiles", name: "dotfiles", path: "/dotfiles", kind: "repo", group: "/dotfiles", root: "/dotfiles", branch: "main", repository: "dotfiles", identity: "", available: true },
      { id: "/scratch", name: "scratch", path: "/scratch", kind: "folder", group: "", root: "/scratch", branch: "", repository: "", identity: "", available: true },
    ],
  }
  assert.deepEqual(shown(launcherSections(several, [], "", "")), [
    ["work", ["app", "notes", "Everything in work"]], ["Folders", ["dotfiles", "scratch"]],
  ])
})

test("the keyboard walks every row that opens, and worktrees once shown", () => {
  const ids = (last: string, query: string, expanded: string[] = []) =>
    launcherLines(launcherSections(response, [], last, query), new Set(expanded)).map((line) => line.row.id)
  assert.deepEqual(ids("", ""), ["/work/app", "/work/notes", "/work"])
  assert.deepEqual(ids("", "", ["/work/app"]), ["/work/app", "/work/app", "/work/app-fix", "/work/notes", "/work"])
  // Enter takes the first line: the last opened project, or a search's best match.
  assert.equal(ids("/work/app-fix", "")[0], "/work/app-fix")
  assert.equal(ids("/work/app-fix", "notes")[0], "/work/notes")
  const blocked: ProjectsResponse = { ...response, roots: [{ path: "/work", name: "work", isRepo: false, problem: "blocked" }], projects: [] }
  assert.deepEqual(launcherLines(launcherSections(blocked, [], "", ""), new Set()), [])
})

test("identities drop only GitHub's host", () => {
  assert.equal(shortIdentity("github.com/acme/api"), "acme/api")
  assert.equal(shortIdentity("gitlab.com/acme/api"), "gitlab.com/acme/api")
})

test("an identity lists only its repository's checkouts and shows the identity", () => {
  const zero = "github.com/flexdinesh/zero"
  const withIdentity: ProjectsResponse = {
    ...response,
    projects: response.projects.map((project) => project.group === "/work/app" ? { ...project, identity: zero } : project),
  }
  // A remembered folder outside the identity does not show as opened.
  const rows = projectListSections(withIdentity, ["/work/notes/sub", "/work/app-fix"], "", "", zero).flatMap((section) => section.rows)
  assert.deepEqual(rows.map((entry) => [entry.row.name, entry.row.identity, entry.row.id]), [["app", zero, "/work/app-fix"]])
  assert.deepEqual(rows[0]?.worktrees.map((member) => [member.name, member.identity]), [["main", ""], ["fix", ""]])
  // Without one, every project lists and rows carry their identity.
  const all = projectListSections(withIdentity, [], "", "").flatMap((section) => section.rows)
  assert.deepEqual(all.map((entry) => [entry.row.name, entry.row.identity]), [["work", ""], ["app", zero], ["notes", ""]])
})

test("the filter matches a row's identity", () => {
  const withIdentity: ProjectsResponse = {
    ...response,
    projects: response.projects.map((project) => project.id === "/work/notes" ? { ...project, identity: "gitlab.com/me/journal" } : project),
  }
  const rows = projectListSections(withIdentity, [], "", "gitlab.com/me").flatMap((section) => section.rows)
  assert.deepEqual(rows.map((entry) => entry.row.id), ["/work/notes"])
})
