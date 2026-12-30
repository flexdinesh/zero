import type { ChangedFile, ChangesResponse, CommitBlock, CommitState, StageState } from "@zero/contracts"

// Pure decisions behind staging and committing (decision 0209): what a
// checkbox shows, what the commit button says, and why it can't commit.

// PendingStages are stage requests not answered yet, by path: true stages.
// The boxes show them at once.
export type PendingStages = ReadonlyMap<string, boolean>

// withPending is a file's stage once its pending request is answered.
function withPending(path: string, stage: StageState, pending: PendingStages): StageState {
  const wanted = pending.get(path)
  return wanted === undefined ? stage : wanted ? "all" : "none"
}

// Staging is the change list's index state as the UI shows it.
export interface Staging {
  stages: ReadonlyMap<string, StageState>
  // count is every staged change, the ones a truncated list dropped included.
  count: number
  // allStaged reports that Stage All would change nothing.
  allStaged: boolean
}

export function stagingOf(changes: ChangesResponse | null, pending: PendingStages): Staging {
  const stages = new Map<string, StageState>()
  let count = changes?.staged ?? 0
  let allStaged = changes !== null && changes.files.length > 0 && !changes.truncated
  for (const file of changes?.files ?? []) {
    const before = file.stage ?? "none"
    const stage = withPending(file.path, before, pending)
    stages.set(file.path, stage)
    if (stage !== "none" && before === "none") count++
    if (stage === "none" && before !== "none") count--
    if (stage !== "all") allStaged = false
  }
  for (const file of changes?.stagedOnly ?? []) {
    if (pending.has(file.path)) count--
    else stages.set(file.path, "partial")
  }
  return { stages, count: Math.max(0, count), allStaged }
}

// listedChanges are the pane's rows: the changes, then what only the index
// holds, which a commit would take all the same.
export function listedChanges(files: readonly ChangedFile[], stagedOnly: readonly ChangedFile[]): { files: ChangedFile[]; indexOnly: ReadonlySet<string> } {
  const shown = new Set(files.map((file) => file.path))
  const extra = stagedOnly.filter((file) => !shown.has(file.path))
  return { files: [...files, ...extra], indexOnly: new Set(extra.map((file) => file.path)) }
}

// combinedStage is a folder's stage from its files'.
export function combinedStage(stages: readonly StageState[]): StageState {
  if (stages.length > 0 && stages.every((stage) => stage === "all")) return "all"
  return stages.every((stage) => stage === "none") ? "none" : "partial"
}

// stageChecked is a stage as a checkbox shows it.
export function stageChecked(stage: StageState): boolean | "mixed" {
  return stage === "partial" ? "mixed" : stage === "all"
}

// stageTitle is a checkbox's tooltip: what a click does.
export function stageTitle(stage: StageState): string {
  if (stage === "partial") return "Changed since it was staged: stage the rest (S)"
  return stage === "all" ? "Unstage (S)" : "Stage (S)"
}

// stageWords end a row's accessible name; "" when nothing is staged.
export function stageWords(stage: StageState): string {
  return stage === "all" ? "staged" : stage === "partial" ? "partly staged" : ""
}

// BlockNotice says why a checkout takes no commit and how to fix it.
export interface BlockNotice {
  text: string
  commands: readonly string[]
}

const blockNotices: Readonly<Record<Exclude<CommitBlock, "" | "notRepository">, BlockNotice>> = {
  unauthenticated: { text: "This server shares files without authentication, so it can't commit. Use --remote or --tailscale instead.", commands: [] },
  readOnlyRoot: { text: "This folder was opened with --read-only, so it can't commit.", commands: [] },
  noGit: { text: "Committing needs git. Install it on the machine that serves this folder, then refresh.", commands: [] },
  oldGit: { text: "Committing needs git 2.26 or later. Update git on the machine that serves this folder, then refresh.", commands: [] },
  noIdentity: {
    text: "Git doesn't know who you are. Set your name and email where this folder is served, then refresh.",
    commands: ['git config --global user.name "Your Name"', 'git config --global user.email "you@example.com"'],
  },
  conflicts: { text: "Some files have merge conflicts. Resolve them in your editor or a terminal, then commit.", commands: [] },
  inProgress: { text: "A merge, rebase, cherry-pick, or revert is in progress. Finish it in a terminal, then commit here.", commands: [] },
}

export function blockNotice(block: CommitBlock): BlockNotice | null {
  return block === "" || block === "notRepository" ? null : blockNotices[block]
}

// stageBlocked is why the checkboxes are inert; "" when they work. Staging
// needs no author.
export function stageBlocked(state: CommitState | null): string {
  if (!state) return ""
  if (state.running) return "A commit is running"
  if (state.blocked === "noIdentity") return ""
  return blockNotice(state.blocked)?.text ?? ""
}

export function fileCount(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "File" : "Files"}`
}

// commitLabel is the commit button's label: what a click takes.
export function commitLabel({ amend, busy, staged }: { amend: boolean; busy: boolean; staged: number }): string {
  if (busy) return "Committing…"
  if (amend) return "Amend Last Commit"
  return staged > 0 ? `Commit ${fileCount(staged)}` : "Commit"
}

// canCommit needs a message and something to commit; an amend may change the
// message alone.
export function canCommit({ amend, message, staged }: { amend: boolean; message: string; staged: number }): boolean {
  return message.trim() !== "" && (amend || staged > 0)
}

// subjectLimit is the length past which git hosts cut a commit's subject.
export const subjectLimit = 72

// commitHint is the line beside the commit button.
export function commitHint(message: string, keys: string): string {
  if (!message.trim()) return "Enter a message"
  const subject = message.trimStart().split("\n", 1)[0] ?? ""
  const length = [...subject].length
  return length > subjectLimit ? `Subject is ${length.toLocaleString()} characters` : keys
}

// elapsed is how long a commit has run, short enough to sit beside Cancel.
export function elapsed(seconds: number): string {
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`
}

// outputTail is the last lines of git's output, and whether lines were left
// out.
export function outputTail(output: string, lines: number): { text: string; cut: boolean } {
  const all = output.trimEnd().split("\n")
  return { text: all.slice(-lines).join("\n"), cut: all.length > lines }
}

// holdsMessage reports that a commit's message is the draft's, give or take
// its trailers: the draft was committed.
export function holdsMessage(committed: string, draft: string): boolean {
  const text = draft.trim()
  return text !== "" && (committed.trim() === text || committed.startsWith(`${text}\n`))
}
