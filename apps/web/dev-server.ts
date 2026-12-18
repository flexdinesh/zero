import { createHash } from "node:crypto"

import {
  isBufferDiffRequest, isFeedbackCompare, isFeedbackElement, isFeedbackRect, isFeedbackScroll, isFeedbackViewport, isSaveDocument,
  type DiffResponse, type DiffSide, type Feedback, type FeedbackAttachment, type FeedbackPage, type FeedbackRect, type FeedbackStatus, type FeedbackSummary, type FeedbackThread,
  type FeedbackVisual, type LineDiff, type PageData,
} from "@zero/contracts"

export interface NetworkAddress {
  address: string
  family: string
  internal: boolean
}

export type NetworkInterfaces = Readonly<
  Record<string, readonly NetworkAddress[] | undefined>
>

export type Environment = Readonly<Record<string, string | undefined>>

export interface DevServerUrl {
  label: "Local" | "Host" | "Network"
  url: string
}

export interface MockFixture {
  name: string
  status: number
  contentType?: string
  // event streams the fixture as one server-sent event of this name and
  // keeps the response open, as /api/events does.
  event?: string
}

// Maps keep request paths such as "constructor" from hitting prototype keys.
const mockPages: ReadonlyMap<string, string> = new Map([
  ["assets/preview.png", "page-image.json"],
  ["assets/sample.bin", "page-binary.json"],
  ["code/app.js", "page-js.json"],
  ["code/styles.css", "page-css.json"],
  ["config/broken.json", "page-json-broken.json"],
  ["config/settings.json", "page-json.json"],
  ["guides/code-blocks.md", "page-code-blocks.json"],
  ["guides/diagrams.md", "page-diagrams.json"],
  ["guides/getting-started.md", "page-document.json"],
  ["guides/request-flow.mmd", "page-mermaid.json"],
  ["logs/enormous.log", "page-too-large.json"],
  ["logs/huge.log", "page-large.json"],
  ["navigation/greet.go", "page-go.json"],
])

const mockFormats: ReadonlyMap<string, MockFixture> = new Map([
  ["config/broken.json", { name: "format-error.json", status: 422 }],
  ["config/settings.json", { name: "format-settings.json", status: 200 }],
])

const mockRaw: ReadonlyMap<string, MockFixture> = new Map([
  ["assets/preview.png", { name: "raw-preview.png", status: 200, contentType: "image/png" }],
])

// One diff per change in changes.json; other paths are not changes.
const mockDiffs: ReadonlyMap<string, string> = new Map([
  ["assets/sample.bin", "diff-binary.json"],
  ["code/app.js", "diff-added.json"],
  ["code/main.go", "diff-modified.json"],
  ["config/zero.toml", "diff-deleted.json"],
  ["guides/getting-started.md", "diff-renamed.json"],
  ["guides/new-guide.md", "diff-untracked.json"],
  ["notes.txt", "diff-too-large.json"],
  ["notes/hunks.txt", "diff-hunks.json"],
])

// One commit in commits.json lists files; each reuses a diff of its status.
const mockCommit = "3577ec6f1d2e4b8a9c0d7e6f5a4b3c2d1e0f9a8b"
const mockCommitDiffs: ReadonlyMap<string, string> = new Map([
  ["code/app.js", "diff-added.json"],
  ["code/main.go", "diff-modified.json"],
  ["config/zero.toml", "diff-deleted.json"],
  ["guides/getting-started.md", "diff-renamed.json"],
])

// The branch, and the range spanning both commits in commits.json, list the
// same files as mockCommit and reuse its diffs.
const mockRangeFrom = "4f76e9a2b3c4d5e6f708192a3b4c5d6e7f8091a2"

// The branch with uncommitted changes lists changes.json's files, which hold
// the branch's, and reuses the working tree's diffs and stats.
function historyDiffs(params: URLSearchParams): ReadonlyMap<string, string> | undefined {
  if (params.has("commit")) return params.get("commit") === mockCommit ? mockCommitDiffs : undefined
  if (params.has("branch")) return params.get("uncommitted") === "1" ? mockDiffs : mockCommitDiffs
  if (params.has("from") || params.has("to")) return mockRange(params) ? mockCommitDiffs : undefined
  return mockDiffs
}

function mockRange(params: URLSearchParams): boolean {
  return params.get("from") === mockRangeFrom && params.get("to") === mockCommit
}

const notFound: MockFixture = { name: "error-not-found.json", status: 404 }

// Local branches refs.json lists; branch-stack.json stacks the feature ones.
const mockLocalBranches: ReadonlySet<string> = new Set([
  "feature/commit-history",
  "feature/island-layout",
  "feature/review-rail",
  "main",
  "release/0.9",
])

// Bases refs.json lists; another base is unknown. The branch fixtures stay
// the same whichever base is chosen.
const mockBases: ReadonlySet<string> = new Set([
  ...mockLocalBranches,
  "origin/feature/commit-history",
  "origin/main",
  "origin/release/0.9",
])

// mockUnknownBase rejects a base, then a head, refs.json does not list; a
// head must be local. The branch fixtures stay the same whichever is chosen.
function mockUnknownBase(params: URLSearchParams): MockFixture | undefined {
  const base = params.get("base")
  if (base !== null && base !== "" && !mockBases.has(base)) return { name: "error-unknown-base.json", status: 400 }
  const head = params.get("head")
  return head === null || head === "" || mockLocalBranches.has(head) ? undefined : { name: "error-unknown-head.json", status: 400 }
}

// compare-stats.json counts changes.json's files; compare-stats-history.json
// counts the files the mock commit, branch, and range share.
function mockCompareStats(params: URLSearchParams): MockFixture {
  switch (params.get("compare")) {
    case "working":
      return { name: "compare-stats.json", status: 200 }
    case "branch":
      return mockUnknownBase(params)
        ?? { name: params.get("uncommitted") === "1" ? "compare-stats.json" : "compare-stats-history.json", status: 200 }
    case "commit":
      return params.get("commit") === mockCommit ? { name: "compare-stats-history.json", status: 200 } : notFound
    case "range":
      return mockRange(params) ? { name: "compare-stats-history.json", status: 200 } : notFound
    default:
      return notFound
  }
}

export function primaryLanIpv4(
  interfaces: NetworkInterfaces,
): string | undefined {
  for (const addresses of Object.values(interfaces)) {
    for (const candidate of addresses ?? []) {
      if (candidate.family === "IPv4" && !candidate.internal) {
        return candidate.address
      }
    }
  }

  return undefined
}

export function devServerUrls(
  port: number,
  lanAddress: string | undefined,
): readonly DevServerUrl[] {
  const urls: DevServerUrl[] = [
    { label: "Local", url: `http://localhost:${port}/` },
    { label: "Host", url: `http://0.0.0.0:${port}/` },
  ]

  if (lanAddress !== undefined) {
    urls.push({ label: "Network", url: `http://${lanAddress}:${port}/` })
  }

  return urls
}

export function formatDevServerUrl({ label, url }: DevServerUrl): string {
  return `  ➜  ${label}:${" ".repeat(8 - label.length)}${url}`
}

// Unset or empty uses the fallback; anything but a TCP port fails startup.
export function devServerPort(
  environment: Environment,
  name: string,
  fallback: number,
): number {
  const raw = environment[name]

  if (raw === undefined || raw === "") {
    return fallback
  }

  const port = /^\d+$/.test(raw) ? Number(raw) : Number.NaN
  if (!(port >= 1 && port <= 65535)) {
    throw new Error(`${name} must be a port from 1 to 65535, got "${raw}"`)
  }

  return port
}

export function isSshSession(environment: Environment): boolean {
  return ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"].some(
    (name) => Boolean(environment[name]),
  )
}

export function shouldOpenBrowser(environment: Environment): boolean {
  return ["dev", "dev:mock"].includes(environment.npm_lifecycle_event ?? "")
    && !isSshSession(environment)
}

export function mockFixtureName(method: string, rawURL: string): MockFixture | undefined {
  const write = method === "POST" && /^\/(?:stage|commit|undo-commit)$/.test(rawURL)
  if (method !== "GET" && !write) return undefined
  const url = new URL(rawURL, "http://localhost")
  switch (url.pathname) {
    case "/metrics":
      return { name: "metrics.json", status: 200 }
    case "/diagnostics":
      return { name: "diagnostics.json", status: 200 }
    case "/search-documents":
      return { name: "search-documents.json", status: 200 }
    case "/projects":
      return { name: "projects.json", status: 200 }
    case "/directories":
      return { name: "directories.json", status: 200 }
    case "/tree":
      return { name: "tree.json", status: 200 }
    case "/page": {
      const path = url.searchParams.get("path")
      if (path === null) return { name: "page-index.json", status: 200 }
      // One snapshot: navigation/greet.go at the mock commit.
      if (url.searchParams.has("at")) {
        return path === "navigation/greet.go" && url.searchParams.get("at") === mockCommit
          ? { name: "page-commit.json", status: 200 }
          : { name: "page-missing.json", status: 404 }
      }
      const page = mockPages.get(path)
      return page ? { name: page, status: 200 } : { name: "page-missing.json", status: 404 }
    }
    case "/format":
      return mockFormats.get(url.searchParams.get("path") ?? "") ?? notFound
    case "/raw":
      return mockRaw.get(url.searchParams.get("path") ?? "") ?? notFound
    // One navigation scenario: Format in navigation/greet.go.
    case "/definition":
      return { name: "definition.json", status: 200 }
    case "/references":
      return { name: "references.json", status: 200 }
    case "/navigation-status":
      return { name: "navigation-status.json", status: 200 }
    case "/changes":
      return { name: "changes.json", status: 200 }
    // The mock repository stays as it is: staging and committing answer it.
    case "/stage":
      return { name: "changes.json", status: 200 }
    case "/commit":
    case "/undo-commit":
      return { name: "commit-state.json", status: 200 }
    case "/diff": {
      const unknownBase = url.searchParams.has("branch") ? mockUnknownBase(url.searchParams) : undefined
      if (unknownBase) return unknownBase
      const diff = historyDiffs(url.searchParams)?.get(url.searchParams.get("path") ?? "")
      return diff ? { name: diff, status: 200 } : notFound
    }
    case "/commits":
      return mockUnknownBase(url.searchParams)
        ?? { name: url.searchParams.get("range") === "all" ? "commits-all.json" : "commits.json", status: 200 }
    case "/commit-files":
      return url.searchParams.get("commit") === mockCommit ? { name: "commit-files.json", status: 200 } : notFound
    case "/branch-files":
      return mockUnknownBase(url.searchParams)
        ?? { name: url.searchParams.get("uncommitted") === "1" ? "branch-files-uncommitted.json" : "branch-files.json", status: 200 }
    case "/range-files":
      return mockRange(url.searchParams) ? { name: "range-files.json", status: 200 } : notFound
    case "/refs":
      return { name: "refs.json", status: 200 }
    case "/branch-stack":
      return mockUnknownBase(url.searchParams) ?? { name: "branch-stack.json", status: 200 }
    case "/compare-stats":
      return mockCompareStats(url.searchParams)
    // One blame: navigation/greet.go, in the working tree or at the mock commit.
    case "/blame": {
      const at = url.searchParams.get("at")
      return url.searchParams.get("path") === "navigation/greet.go" && (at === null || at === mockCommit)
        ? { name: "blame.json", status: 200 }
        : notFound
    }
    // One walkthrough reads in full; the other is gone.
    case "/walkthroughs":
      return { name: "walkthroughs.json", status: 200 }
    // The mock project is always watched and never changes.
    case "/events":
      return { name: "events-status.json", status: 200, contentType: "text/event-stream", event: "status" }
    case "/walkthrough":
      return url.searchParams.get("id") === "greeting-tour"
        ? { name: "walkthrough-tour.json", status: 200 }
        : { name: "error-walkthrough-unavailable.json", status: 404 }
    default:
      return undefined
  }
}

// MockResponse is an in-memory mock's answer: JSON, 204 with no body, or
// bytes of contentType (an attachment).
export interface MockResponse {
  status: number
  body: string
  bytes?: Uint8Array
  contentType?: string
}

export interface MockFeedbackRequest {
  method: string
  url: string
  body: string
  // bytes is the raw body, for uploads.
  bytes?: Uint8Array
}

// mockUploadLimit is the attachment upload limit (decision 0176).
const mockUploadLimit = 8 << 20
const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

// pngSize reads a PNG's IHDR size; null for anything else.
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || !pngSignature.every((byte, index) => bytes[index] === byte)) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

function inside(rect: FeedbackRect, image: { width: number; height: number }): boolean {
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) && rect.x >= 0 && rect.y >= 0 && rect.width >= 1 && rect.height >= 1
    && rect.x + rect.width <= image.width && rect.y + rect.height <= image.height
}

function isLoopbackURL(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return host === "localhost" || host.endsWith(".localhost") || host.startsWith("127.") || host === "[::1]"
  } catch {
    return false
  }
}

function jsonResponse(status: number, value: unknown): MockResponse {
  return { status, body: JSON.stringify(value) }
}

function invalidFeedback(problems: readonly string[]): MockResponse {
  return jsonResponse(400, { error: problems.join("\n"), code: "invalidFeedback" })
}

function escapeHTML(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;")
}

// mockBodyHTML renders a message as paragraphs of escaped text; the server
// renders Markdown.
function mockBodyHTML(body: string): string {
  return body.split(/\n{2,}/).filter((part) => part.trim()).map((part) => `<p>${escapeHTML(part.trim())}</p>\n`).join("")
}

function parseJSONObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null
  } catch {
    return null
  }
}

function awaitingOf(thread: FeedbackThread): FeedbackThread["awaiting"] {
  const last = thread.messages.at(-1)
  if (last?.author === "agent") return "user"
  return thread.status === "open" && last?.author === "user" ? "agent" : "none"
}

function summaryOf(feedback: Feedback): FeedbackSummary {
  const count = (test: (thread: FeedbackThread) => boolean) => feedback.threads.filter(test).length
  return {
    id: feedback.id,
    branch: feedback.branch,
    threads: feedback.threads.length,
    open: count((thread) => thread.status === "open"),
    awaitingAgent: count((thread) => thread.awaiting === "agent"),
    awaitingUser: count((thread) => thread.awaiting === "user"),
    updatedAt: feedback.updatedAt,
  }
}

const mockFeedbackStatuses: ReadonlySet<string> = new Set(["open", "resolved", "wontfix"])

function isMockStatus(value: unknown): value is FeedbackStatus {
  return typeof value === "string" && mockFeedbackStatuses.has(value)
}

// mockFeedbackStore answers the feedback routes from memory for pnpm
// dev:mock (decision 0120), seeded with the fixtures: current is the
// checkout's branch's feedback; listed summarizes other branches', which read
// as empty until written. Locations stay as written; the server resolves them.
// attachments seeds screenshots by attachment id; uploads join them when a
// visual thread or a message takes them (decisions 0176, 0197). The mock is the project's own
// host, so loopback pages read as the project's.
export function mockFeedbackStore(
  current: Feedback,
  listed: readonly FeedbackSummary[],
  now: () => string = () => new Date().toISOString(),
  attachments: ReadonlyMap<string, Uint8Array> = new Map(),
) {
  const store = new Map<string, Feedback>([[current.id, current]])
  const images = new Map(attachments)
  const staged = new Map<string, FeedbackAttachment>()
  let uploads = 0
  const summaries = new Map(listed.filter((summary) => summary.id !== current.id).map((summary): [string, FeedbackSummary] => [summary.id, summary]))
  let currentId = current.id
  const currentBranch = current.branch

  const find = (id: string, project: string): Feedback | null => {
    const found = store.get(id || currentId)
    if (found) return { ...found, project }
    const summary = summaries.get(id)
    if (summary) return { id, project, branch: summary.branch, threads: [], createdAt: summary.updatedAt, updatedAt: summary.updatedAt }
    return id ? null : { id: "", project, branch: currentBranch, threads: [], createdAt: "", updatedAt: "" }
  }
  const save = (feedback: Feedback) => {
    store.set(feedback.id, feedback)
    summaries.delete(feedback.id)
    if (feedback.branch === currentBranch) currentId = feedback.id
  }
  const unavailable = (id: string) => jsonResponse(404, { error: `no feedback ${id} for this repository`, code: "feedbackUnavailable" })

  function upload(bytes: Uint8Array | undefined): MockResponse {
    if (!bytes || bytes.length === 0) return invalidFeedback(["body: is empty"])
    if (bytes.length > mockUploadLimit) return jsonResponse(413, { error: "the image is larger than 8 MiB" })
    const size = pngSize(bytes)
    if (!size) return invalidFeedback(["body: is not a PNG image"])
    uploads++
    const id = `at-mockup${"abcdefghijklmnopqrstuvwxyz"[uploads % 26] ?? "a"}${"abcdefghijklmnopqrstuvwxyz"[Math.floor(uploads / 26) % 26] ?? "a"}`
    const attachment: FeedbackAttachment = {
      id, mediaType: "image/png", ...size, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
    }
    staged.set(id, attachment)
    images.set(id, bytes)
    return jsonResponse(201, { ...attachment, expiresAt: new Date(Date.parse(now()) + 3_600_000).toISOString() })
  }

  // visualOf reads a draft's visual target against the staged uploads.
  function visualOf(draft: unknown, problems: string[]): FeedbackVisual | undefined {
    if (typeof draft !== "object" || draft === null) {
      problems.push("visual: must be an object")
      return undefined
    }
    const value = Object.fromEntries(Object.entries(draft))
    const attachment = typeof value.attachment === "string" ? staged.get(value.attachment) : undefined
    if (!attachment) problems.push("visual.attachment: is not a live upload of this repository")
    if (!isFeedbackRect(value.rect) || (attachment && !inside(value.rect, attachment))) problems.push("visual.rect: must lie inside the image")
    let page: FeedbackPage | undefined
    if (value.page !== undefined) {
      const raw = typeof value.page === "object" && value.page !== null ? Object.fromEntries(Object.entries(value.page)) : {}
      const url = typeof raw.url === "string" ? raw.url : ""
      if (!/^https?:\/\//.test(url)) problems.push("visual.page.url: must be http or https")
      if (!isFeedbackViewport(raw.viewport) || !isFeedbackScroll(raw.scroll)) problems.push("visual.page: needs a viewport and scroll")
      else {
        page = {
          url, ...(typeof raw.title === "string" && raw.title ? { title: raw.title } : {}), viewport: raw.viewport, scroll: raw.scroll,
          ...(isFeedbackRect(raw.clip) ? { clip: raw.clip } : {}), ...(isLoopbackURL(url) ? { localhost: "project" as const } : {}),
        }
      }
    }
    if (value.element !== undefined && (!isFeedbackElement(value.element) || !page)) problems.push("visual.element: needs a page")
    if (!attachment || !isFeedbackRect(value.rect) || problems.length > 0) return undefined
    staged.delete(attachment.id)
    // An external page records no commit, as the server (decision 0200).
    const external = page !== undefined && page.localhost === undefined
    return {
      attachment, rect: value.rect, ...(page ? { page } : {}), ...(isFeedbackElement(value.element) ? { element: value.element } : {}),
      ...(external ? {} : { head: "4e1d8c2b7a9f0e3d5c6b1a2f8e7d9c0b3a4f5e6d" }), available: true,
    }
  }

  function createThread(draft: Record<string, unknown>): MockResponse {
    if (draft.visual !== undefined) return createVisualThread(draft)
    const problems: string[] = []
    const project = typeof draft.project === "string" ? draft.project : ""
    const id = typeof draft.id === "string" ? draft.id : ""
    const path = typeof draft.path === "string" ? draft.path : ""
    const body = typeof draft.body === "string" ? draft.body.trim() : ""
    const side = draft.side === "old" ? "old" : "new"
    const lines = Array.isArray(draft.lines) && draft.lines.length === 2 && draft.lines.every((line) => Number.isSafeInteger(line) && line > 0)
      ? draft.lines.filter((line): line is number => typeof line === "number") : undefined
    if (!project) problems.push("project: is required")
    if (!path) problems.push("path: is required")
    if (!body) problems.push("body: is empty")
    if (draft.lines !== undefined && !lines) problems.push("lines: must be [start, end]")
    if (problems.length > 0) return invalidFeedback(problems)
    const existing = find(id, project)
    if (!existing) return unavailable(id)
    const time = now()
    const compare = isFeedbackCompare(draft.compare) ? draft.compare : undefined
    const thread: FeedbackThread = {
      number: Math.max(0, ...existing.threads.map((entry) => entry.number)) + 1,
      status: "open",
      awaiting: "agent",
      anchor: { path, side, ...(lines ? { lines } : {}), ...(compare ? { compare } : {}) },
      location: { state: "anchored", path, side, ...(lines ? { lines } : {}) },
      messages: [{ number: 1, author: "user", body, bodyHTML: mockBodyHTML(body), createdAt: time }],
      createdAt: time,
      updatedAt: time,
    }
    save({ ...existing, id: existing.id || "fb-mockcu", threads: [...existing.threads, thread], createdAt: existing.createdAt || time, updatedAt: time })
    return jsonResponse(200, thread)
  }

  function createVisualThread(draft: Record<string, unknown>): MockResponse {
    const problems: string[] = []
    const project = typeof draft.project === "string" ? draft.project : ""
    const id = typeof draft.id === "string" ? draft.id : ""
    const body = typeof draft.body === "string" ? draft.body.trim() : ""
    if (!project) problems.push("project: is required")
    if (!body) problems.push("body: is empty")
    for (const field of ["path", "side", "lines", "compare"]) if (draft[field] !== undefined) problems.push(`${field}: a visual thread has none`)
    const existing = find(id, project)
    if (!existing) return unavailable(id)
    const visual = visualOf(draft.visual, problems)
    if (!visual || problems.length > 0) return invalidFeedback(problems)
    const time = now()
    const thread: FeedbackThread = {
      number: Math.max(0, ...existing.threads.map((entry) => entry.number)) + 1,
      status: "open",
      awaiting: "agent",
      visual,
      messages: [{ number: 1, author: "user", body, bodyHTML: mockBodyHTML(body), createdAt: time }],
      createdAt: time,
      updatedAt: time,
    }
    save({ ...existing, id: existing.id || "fb-mockcu", threads: [...existing.threads, thread], createdAt: existing.createdAt || time, updatedAt: time })
    return jsonResponse(200, thread)
  }

  function postMessage(draft: Record<string, unknown>): MockResponse {
    const project = typeof draft.project === "string" ? draft.project : ""
    const id = typeof draft.id === "string" ? draft.id : ""
    const body = typeof draft.body === "string" ? draft.body.trim() : ""
    const status = isMockStatus(draft.status) ? draft.status : undefined
    const author = draft.author === "agent" ? "agent" : "user"
    if (!body && !status) return invalidFeedback(["body: is empty and no status is set"])
    const attachment = typeof draft.attachment === "string" && draft.attachment ? staged.get(draft.attachment) : undefined
    if (typeof draft.attachment === "string" && draft.attachment && !attachment) return invalidFeedback(["attachment: is not an upload of this repository, or it expired after 1 hour"])
    const existing = id ? find(id, project) : null
    if (!existing) return unavailable(id)
    const target = existing.threads.find((thread) => thread.number === draft.thread)
    if (!target) return invalidFeedback([`thread: feedback ${id} has no thread ${String(draft.thread)}`])
    const time = now()
    const reopen = !status && author === "user" && target.status !== "open"
    const next = status ?? (reopen ? "open" : target.status)
    const message = {
      number: target.messages.length + 1, author, ...(typeof draft.name === "string" && draft.name ? { name: draft.name } : {}),
      body, bodyHTML: mockBodyHTML(body), ...(status ? { status } : {}), ...(attachment ? { image: { attachment, available: true } } : {}), createdAt: time,
    } satisfies FeedbackThread["messages"][number]
    if (attachment) staged.delete(attachment.id)
    const updated: FeedbackThread = { ...target, status: next, messages: [...target.messages, message], updatedAt: time }
    const thread = { ...updated, awaiting: awaitingOf(updated) }
    save({ ...existing, threads: existing.threads.map((entry) => entry.number === thread.number ? thread : entry), updatedAt: time })
    return jsonResponse(200, thread)
  }

  return {
    handle({ body, bytes, method, url: rawURL }: MockFeedbackRequest): MockResponse | undefined {
      const url = new URL(rawURL, "http://localhost")
      const params = url.searchParams
      const project = params.get("project") ?? ""
      const id = params.get("id") ?? ""
      switch (`${method} ${url.pathname}`) {
        case "GET /feedback": {
          const feedback = find(id, project)
          return feedback ? jsonResponse(200, feedback) : unavailable(id)
        }
        case "GET /feedback-list":
          return jsonResponse(200, [...[...store.values()].filter((feedback) => feedback.threads.length > 0).map(summaryOf), ...summaries.values()]
            .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)))
        case "POST /feedback-threads": {
          const draft = parseJSONObject(body)
          return draft ? createThread(draft) : invalidFeedback(["body: is not a JSON object"])
        }
        case "POST /feedback-attachments":
          return upload(bytes)
        case "GET /feedback-attachment": {
          const image = images.get(params.get("attachment") ?? "")
          const wanted = params.get("attachment")
          const known = find(id, project)?.threads.some((thread) => (thread.visual?.available && thread.visual.attachment.id === wanted)
            || thread.messages.some((message) => message.image?.available && message.image.attachment.id === wanted))
          return image && known ? { status: 200, body: "", bytes: image, contentType: "image/png" } : unavailable(id)
        }
        case "POST /feedback-messages": {
          const draft = parseJSONObject(body)
          return draft ? postMessage(draft) : invalidFeedback(["body: is not a JSON object"])
        }
        case "DELETE /feedback-threads": {
          const existing = id ? find(id, project) : null
          if (!existing) return unavailable(id)
          save({ ...existing, threads: existing.threads.filter((thread) => String(thread.number) !== params.get("thread")) })
          return { status: 204, body: "" }
        }
        case "DELETE /feedback": {
          if (!id || !(store.delete(id) || summaries.delete(id))) return unavailable(id)
          if (id === currentId) currentId = ""
          return { status: 204, body: "" }
        }
        default:
          return undefined
      }
    },
  }
}

export type MockFeedbackStore = ReturnType<typeof mockFeedbackStore>

// mockRevision is a text's revision as the server names it: its sha256.
export function mockRevision(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

// mockEditStore answers saves and buffer diffs from memory for pnpm
// dev:mock (decision 0196). Saved text lies over the page fixtures' source;
// readPage reads a path's page as the fixtures have it, and diff stands in
// for the server's line diff.
export function mockEditStore(diff: (before: string | null, after: string) => LineDiff) {
  const saved = new Map<string, string>()

  // page lays a saved file's text over its working-tree page.
  const page = (read: PageData): PageData => {
    const text = saved.get(read.selected)
    if (read.at || text === undefined) return read
    return { ...read, source: text, fileSize: new TextEncoder().encode(text).length, hasFile: true, revision: mockRevision(text) }
  }

  const disk = async (path: string, readPage: (path: string) => Promise<PageData | null>): Promise<PageData | null> => {
    const read = await readPage(path)
    return read && page(read)
  }

  return {
    page,
    async handle({ body, method, url: rawURL }: MockFeedbackRequest, readPage: (path: string) => Promise<PageData | null>): Promise<MockResponse | undefined> {
      const url = new URL(rawURL, "http://localhost")
      switch (`${method} ${url.pathname}`) {
        case "POST /save": {
          const request: unknown = parseJSONObject(body)
          if (!isSaveDocument(request)) return jsonResponse(400, { error: "invalid save request" })
          const current = await disk(request.path, readPage)
          if (current && !current.editable && current.editBlocked) {
            return jsonResponse(403, { error: `${request.path} is read-only (${current.editBlocked})`, code: "readOnly" })
          }
          const exists = current?.hasFile === true
          if (!exists && request.baseRevision !== "") return jsonResponse(409, { error: `${request.path} was deleted`, code: "fileDeleted" })
          if (exists && request.baseRevision !== current.revision) {
            return jsonResponse(409, { error: `${request.path} changed on disk`, code: "fileChanged" })
          }
          saved.set(request.path, request.content)
          return jsonResponse(200, { revision: mockRevision(request.content), size: new TextEncoder().encode(request.content).length })
        }
        case "POST /buffer-diff": {
          const request: unknown = parseJSONObject(body)
          if (!isBufferDiffRequest(request)) return jsonResponse(400, { error: "invalid buffer diff request" })
          const current = await disk(request.path, readPage)
          if (!current?.documentType) return jsonResponse(404, { error: `${request.path} is unavailable` })
          const side = (content: string): DiffSide => ({ content, size: new TextEncoder().encode(content).length, binary: false, tooLarge: false })
          const original = current.hasFile ? side(current.source) : null
          const response: DiffResponse = {
            path: request.path,
            status: original ? "modified" : "added",
            documentType: current.documentType,
            original,
            modified: side(request.content),
            lineDiff: diff(original?.content ?? null, request.content),
          }
          return jsonResponse(200, response)
        }
        default:
          return undefined
      }
    },
  }
}

export type MockEditStore = ReturnType<typeof mockEditStore>
