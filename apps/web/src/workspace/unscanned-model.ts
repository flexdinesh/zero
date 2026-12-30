import { splitTopLevel } from "../features/search/search-scope.ts"

// A project's scan stops at its entry budget and leaves the rest of its
// folders unread until opened (decision 0206). Views that cover files say
// so: these pure functions hold their counts and copy. Counts consider only
// folders gitignore does not keep (TreeData.unreadCount); a gitignored
// folder is never "not scanned".

// NoticePart is a run of a notice's text; code runs name a path.
export interface NoticePart {
  text: string
  code?: true
}

const count = (value: number) => value.toLocaleString()

// foldersNotScanned reads "1 folder not scanned" or "12 folders not scanned".
export function foldersNotScanned(unread: number): string {
  return `${count(unread)} ${unread === 1 ? "folder" : "folders"} not scanned`
}

// fileCountLabel is the status bar's file count: "1,204 files", adding
// "· 3 not scanned" while folders wait to be opened.
export function fileCountLabel(files: number, unread: number): string {
  const label = `${count(files)} ${files === 1 ? "file" : "files"}`
  return unread > 0 ? `${label} · ${count(unread)} not scanned` : label
}

// stoppedScanning explains the not-scanned count. budget is the entries the
// scan reads before stopping; zero when Scan all lifted it, so the folders
// left lie past --depth.
export function stoppedScanning(budget: number): string {
  return budget > 0
    ? `Zero stopped scanning at ${count(budget)} entries to stay fast. Open a folder in the Explorer to scan it, or scan everything now.`
    : "Zero stopped scanning at the depth limit. Open a folder in the Explorer to scan it."
}

// globMeta are the characters that end a glob's literal prefix.
const globMeta = /[*?[\]{}]/

// literalPrefix is the path a glob names before its first metacharacter,
// lowercased (scopes match case-insensitively), without a leading "./".
function literalPrefix(glob: string): string {
  const trimmed = glob.trim().replace(/^\.\//, "")
  const meta = trimmed.search(globMeta)
  return (meta < 0 ? trimmed : trimmed.slice(0, meta)).toLowerCase()
}

// pointedFolders are the unread folders a "files to include" scope points
// into: a comma-separated glob's literal prefix lies inside one ("apps/web/"
// in apps), names one ("apps/web" or "apps/web/"), or begins one ("apps/w"
// begins apps/web). A glob that starts with a metacharacter points nowhere.
export function pointedFolders(include: string, folders: readonly string[]): string[] {
  const prefixes = splitTopLevel(include).map(literalPrefix).filter((prefix) => prefix !== "")
  if (prefixes.length === 0) return []
  return folders.filter((folder) => {
    const name = folder.toLowerCase()
    return prefixes.some((prefix) => prefix === name || prefix.startsWith(`${name}/`) || name.startsWith(prefix))
  })
}

// searchNotice is the Search view's line while folders wait to be opened:
// the folders a "files to include" scope points into by name, else how many
// the search leaves out.
export function searchNotice(unread: number, folders: readonly string[], include: string): NoticePart[] {
  const pointed = pointedFolders(include, folders)
  const [first, second] = pointed
  if (first === undefined) return [{ text: `Search covers scanned folders only. ${foldersNotScanned(unread)}.` }]
  if (second === undefined) return [{ text: first, code: true }, { text: " is not scanned." }]
  if (pointed.length === 2) return [{ text: first, code: true }, { text: " and " }, { text: second, code: true }, { text: " are not scanned." }]
  return [{ text: first, code: true }, { text: ", " }, { text: second, code: true }, { text: `, and ${count(pointed.length - 2)} more are not scanned.` }]
}

// noticeText is a notice's plain text.
export function noticeText(parts: readonly NoticePart[]): string {
  return parts.map((part) => part.text).join("")
}

// Unscanned is what a view needs to say folders wait to be opened: the
// count, the first unread folder paths (tree order), the scan budget, and
// Scan all. Views get null while every folder is scanned.
export interface Unscanned {
  count: number
  folders: readonly string[]
  budget: number
  scanAll(): void
}
