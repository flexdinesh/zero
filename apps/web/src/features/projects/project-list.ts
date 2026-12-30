import type { ProjectsResponse } from "@zero/contracts"

import { projectSections, type ProjectRow } from "./project-picker.ts"

// Pure list logic for ProjectList.tsx, which Welcome renders (decision 0052),
// and ProjectLauncher.tsx, the choose-project page's list (decision 0224).

export interface ProjectListSection {
  title: string
  rows: ProjectListEntry[]
}

export interface ProjectListEntry {
  row: ProjectRow
  // worktrees lists a repository's members when it has several, else none.
  worktrees: ProjectRow[]
}

// projectListSections are the picker's sections without its Browse actions:
// a query flattens them into ranked matches; otherwise each repository with
// several worktrees carries them for inline expansion. An identity keeps
// only that repository's checkouts (decision 0188).
export function projectListSections(response: ProjectsResponse, remembered: readonly string[], current: string, query: string, identity = ""): ProjectListSection[] {
  const filtering = query.trim() !== ""
  const listed = identity ? onlyIdentity(response, identity) : response
  // Folders opened by hand are not checkouts of the identity; remembered
  // checkouts still pick the worktree a repository row opens.
  const opened = identity ? remembered.filter((id) => listed.projects.some((project) => project.id === id)) : remembered
  return projectSections(listed, opened, current, query).flatMap((section): ProjectListSection[] => {
    const rows = section.rows.flatMap((row): ProjectListEntry[] => {
      // Unreadable roots are no checkout of the identity.
      if (row.kind !== "project" || (identity && row.problem !== "")) return []
      const members = !filtering && row.worktrees > 1
        ? projectSections(listed, opened, current, "", row.group).flatMap((group) => group.rows)
          .flatMap((member) => member.kind === "project" ? [member] : [])
        : []
      return [{ row, worktrees: members }]
    })
    return rows.length ? [{ title: section.title, rows }] : []
  })
}

// onlyIdentity keeps the projects of one repository identity.
function onlyIdentity(response: ProjectsResponse, identity: string): ProjectsResponse {
  return { ...response, projects: response.projects.filter((project) => project.identity === identity) }
}

// LauncherEntry is one row of the launcher, and what it is called there.
export interface LauncherEntry extends ProjectListEntry {
  label: string
}

export interface LauncherSection {
  title: string
  // last marks the section that holds only the last opened project.
  last: boolean
  rows: LauncherEntry[]
}

// launcherSections arranges the list for choosing (decision 0224): the last
// opened project first, then each served folder's projects under its name
// with the folder itself last, then the folders that hold nothing else. A
// query or an identity keeps the plain list.
export function launcherSections(response: ProjectsResponse, remembered: readonly string[], last: string, query: string, identity = ""): LauncherSection[] {
  const sections = projectListSections(response, remembered, "", query, identity)
  const plain = (entry: ProjectListEntry): LauncherEntry => ({ ...entry, label: entry.row.name })
  if (query.trim() || identity) return sections.map(({ title, rows }) => ({ title, last: false, rows: rows.map(plain) }))

  const folders: LauncherEntry[] = []
  const groups = sections.flatMap(({ title, rows }): LauncherSection[] => {
    const whole = rows.find(({ row }) => row.servedRoot !== "" && row.projectKind === "folder")
    if (rows.length > 1 && whole) {
      const inside = rows.filter((entry) => entry !== whole).map(plain)
      return [{ title: whole.row.name, last: false, rows: [...inside, { ...whole, label: `Everything in ${whole.row.name}` }] }]
    }
    if (rows.length > 1 || rows.some(({ row }) => row.projectKind === "opened")) return [{ title, last: false, rows: rows.map(plain) }]
    folders.push(...rows.map(plain))
    return []
  })
  const opened = lastEntry(sections, last)
  return [
    ...(opened ? [{ title: "Last opened", last: true, rows: [opened] }] : []),
    ...groups,
    ...(folders.length ? [{ title: "Folders", last: false, rows: folders }] : []),
  ]
}

// lastEntry is the last opened project's own row, a worktree under its
// repository's name, or null when it is not listed.
function lastEntry(sections: readonly ProjectListSection[], last: string): LauncherEntry | null {
  if (!last) return null
  for (const { row, worktrees } of sections.flatMap((section) => section.rows)) {
    const own = worktrees.find((member) => member.id === last) ?? (row.id === last ? row : null)
    if (own && !own.disabled) return { row: { ...own, key: `last:${own.key}` }, worktrees: [], label: row.name }
  }
  return null
}

// LauncherLine is one line the keyboard walks: an entry, or a worktree shown
// under it.
export interface LauncherLine {
  row: ProjectRow
  // group is the repository whose worktrees the line can show or hide.
  group: string
}

// launcherLines are the lines that open, in order; expanded holds the
// repositories whose worktrees show.
export function launcherLines(sections: readonly LauncherSection[], expanded: ReadonlySet<string>): LauncherLine[] {
  return sections.flatMap((section) => section.rows).flatMap(({ row, worktrees }): LauncherLine[] => {
    const group = worktrees.length ? row.group : ""
    const members = group && expanded.has(group) ? worktrees.map((member) => ({ row: member, group })) : []
    return [{ row, group }, ...members]
  }).filter((line) => !line.row.disabled)
}

// shortIdentity drops the host most identities share; other hosts stay.
export function shortIdentity(identity: string): string {
  return identity.replace(/^github\.com\//, "")
}
