import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"

import { isFeedback, type Feedback, type FeedbackAuthor, type FeedbackThread } from "@zero/contracts"
import { indexFeedback } from "./feedback-index.ts"
import {
  activity, agentReplies, anchorKey, anchorLabel, authorLabel, feedbackCompare, feedbackMarkdown, feedbackMeta, feedbackPrompt, groupByFile, isCodeThread, isUnseen,
  locationLabel, markSeen, plainLine, matchesFilter, parseSeen, placeLabel, repliedSince, reviewCompareOf, routeFeedback, routeThread, screenRoute, statusChange,
  threadPrompt, threadRoute, threadTitle, unseenCount, utcTime, type CodeThread,
} from "./feedback-model.ts"
import { localPlace, sandboxZero } from "../../lib/agent-place.ts"

async function repositoryFile(path: string): Promise<string> {
  return readFile(new URL(`../../../../../${path}`, import.meta.url), "utf8")
}

async function fixture(): Promise<Feedback> {
  const value: unknown = JSON.parse(await repositoryFile("testdata/api/default/feedback.json"))
  assert.ok(isFeedback(value))
  return value
}

function thread(feedback: Feedback, number: number): FeedbackThread {
  const found = feedback.threads.find((entry) => entry.number === number)
  assert.ok(found, `thread ${number}`)
  return found
}

function codeThread(feedback: Feedback, number: number): CodeThread {
  const found = thread(feedback, number)
  assert.ok(isCodeThread(found), `code thread ${number}`)
  return found
}

test("Markdown export matches the CLI's output for every thread", async () => {
  const feedback = await fixture()
  const expected = await repositoryFile("testdata/feedback/markdown.md")
  assert.equal(feedbackMarkdown(feedback, feedback.threads), expected)
})

test("Markdown fences outlast backtick runs and go bare without a language", async () => {
  const feedback = await fixture()
  const first = codeThread(feedback, 1)
  const ticks = { ...first, anchor: { ...first.anchor, text: ["const fence = `````"], language: "" } }
  assert.ok(threadPrompt(feedback, ticks).includes("\n``````\nconst fence = `````\n``````\n"))
  const bare = { ...first, anchor: { ...first.anchor, language: undefined } }
  assert.ok(threadPrompt(feedback, bare).includes("code/main.go:7\n```\n"))
  const body = { ...first, messages: first.messages.map((message) => ({ ...message, body: "Trailing  \n\n" })) }
  assert.ok(threadPrompt(feedback, body).endsWith("UTC\nTrailing  \n"))
})

test("Markdown export names empty feedback as the CLI does", async () => {
  const feedback = await fixture()
  assert.equal(feedbackMarkdown({ ...feedback, id: "", threads: [] }, []), "No feedback for branch feature/greeting in /home/user/markdown yet.\n")
  assert.equal(feedbackMarkdown({ ...feedback, id: "", branch: "", threads: [] }, []), "No feedback for detached HEAD in /home/user/markdown yet.\n")
  const closed = feedback.threads.filter((entry) => entry.awaiting !== "agent")
  assert.equal(feedbackMarkdown({ ...feedback, threads: closed }, []),
    "# Feedback fb-3k2q8m\nBranch feature/greeting · /home/user/markdown · no threads awaiting you\n\nNo threads yet.\n")
})

test("titles read the first line of Markdown as plain text", async () => {
  const feedback = await fixture()
  assert.equal(plainLine("Name the **answer** after _what_ it counts."), "Name the answer after what it counts.")
  assert.equal(plainLine("## Use `snake_case` and *not* __this__ or ~~that~~"), "Use snake_case and not this or that")
  assert.equal(plainLine("> - [x] See [the guide](docs/guide.md) and ![logo](a.png) at <https://example.com>"),
    "See the guide and logo at https://example.com")
  assert.equal(plainLine("12. Keep \\*stars\\* and `a*b*c`, and snake_case_names"), "Keep *stars* and a*b*c, and snake_case_names")
  assert.equal(plainLine("2 * 3 * 4"), "2 * 3 * 4")
  const first = thread(feedback, 1)
  const titled = (body: string) => threadTitle({ ...first, messages: [{ number: 1, author: "user", body, bodyHTML: "", createdAt: first.createdAt }] })
  assert.equal(titled("\n\n**Rename** this"), "Rename this")
  assert.equal(titled("```go\nfmt.Println()\n```\nPrefer a constant."), "Prefer a constant.")
  assert.equal(titled("```\n```"), "No message")
})

test("location labels follow lines, sides, moves, and outdated text", async () => {
  const feedback = await fixture()
  assert.equal(locationLabel(codeThread(feedback, 1)), "code/main.go:7")
  assert.equal(locationLabel(codeThread(feedback, 2)), "code/app.js:4-5 (moved from 2-3)")
  assert.equal(locationLabel(codeThread(feedback, 3)), "config/zero.toml:4 (old side) · outdated, code no longer present")
  assert.equal(locationLabel(codeThread(feedback, 4)), "guides/getting-started.md (file)")
  assert.equal(placeLabel(thread(feedback, 2)), "code/app.js:4-5")
  assert.equal(placeLabel(thread(feedback, 3)), "config/zero.toml")
  assert.equal(placeLabel(thread(feedback, 5)), "localhost:5173/settings")
  assert.equal(placeLabel(thread(feedback, 6)), "Screenshot")
})

test("messages name their author and the status they set", async () => {
  const feedback = await fixture()
  const [question, answer] = thread(feedback, 2).messages
  assert.ok(question && answer)
  assert.equal(authorLabel(question), "you")
  assert.equal(authorLabel(answer), "agent · claude")
  assert.equal(authorLabel({ ...answer, name: undefined }), "agent")
  assert.equal(statusChange("resolved"), "resolved this")
  assert.equal(statusChange("wontfix"), "marked this won't fix")
  assert.equal(statusChange("open"), "reopened this")
  assert.equal(threadTitle(thread(feedback, 1)), "Keep the greeting in a constant so the CLI and tests share it.")
  assert.equal(activity(thread(feedback, 1)), "you commented")
  assert.equal(activity(thread(feedback, 2)), "agent replied")
  assert.equal(activity({ ...thread(feedback, 2), messages: [{ ...answer, body: "" }] }), "agent resolved")
})

test("filters and groups threads by file", async () => {
  const feedback = await fixture()
  const numbers = (filter: Parameters<typeof matchesFilter>[1]) => feedback.threads.filter((entry) => matchesFilter(entry, filter)).map((entry) => entry.number)
  assert.deepEqual(numbers("open"), [1, 3, 5])
  assert.deepEqual(numbers("awaiting"), [1, 3, 5])
  assert.deepEqual(numbers("resolved"), [2, 4, 6])
  assert.deepEqual(numbers("all"), [1, 2, 3, 4, 5, 6])
  // Visual threads group after every file (decision 0176).
  assert.deepEqual(groupByFile([...feedback.threads].reverse()).map((group) => [group.kind === "file" ? group.path : "screens", group.threads.map((entry) => entry.number)]), [
    ["code/app.js", [2]], ["code/main.go", [1]], ["config/zero.toml", [3]], ["guides/getting-started.md", [4]], ["screens", [5, 6]],
  ])
  // Files count code threads only; the badge adds open visual threads.
  const index = indexFeedback(feedback)
  assert.deepEqual([...index.counts], [["code/main.go", 1], ["config/zero.toml", 1]])
  assert.equal(index.visualOpen, 1)
})

test("inline threads leave outdated ones to the band, and closed ones to the option", async () => {
  const { files } = indexFeedback(await fixture())
  assert.deepEqual(files.get("code/app.js")?.all.map((entry) => entry.number), [2])
  assert.deepEqual(files.get("code/app.js")?.open, [])
  assert.deepEqual(files.get("config/zero.toml")?.all, [])
  assert.equal(files.get("config/zero.toml")?.outdatedAll, 1)
  assert.equal(files.get("code/main.go")?.outdatedAll, 0)
})

test("agent replies stay unseen until shown at their version", async () => {
  const feedback = await fixture()
  assert.equal(unseenCount({}, feedback), 3)
  assert.equal(isUnseen({}, feedback.id, thread(feedback, 1)), false)
  const seen = markSeen({}, feedback.id, [thread(feedback, 2)])
  assert.equal(unseenCount(seen, feedback), 2)
  assert.equal(markSeen(seen, feedback.id, [thread(feedback, 2)]), seen)
  const updated = { ...thread(feedback, 2), updatedAt: "2026-11-10T10:00:00Z" }
  assert.equal(isUnseen(seen, feedback.id, updated), true)
  assert.equal(unseenCount(seen, { ...feedback, id: "" }), 0)
  assert.deepEqual(parseSeen(JSON.parse(JSON.stringify(seen))), seen)
  assert.deepEqual(parseSeen({ "fb-3k2q8m": { 2: 5, 3: "x" }, bad: [] }), { "fb-3k2q8m": { 3: "x" } })
  assert.deepEqual(parseSeen(null), {})
})

test("the meta line counts threads, the agent's queue, and new replies", async () => {
  const feedback = await fixture()
  assert.equal(feedbackMeta(feedback, 1), "6 threads · 3 awaiting agent · 1 new reply")
  assert.equal(feedbackMeta(feedback, 2), "6 threads · 3 awaiting agent · 2 new replies")
  assert.equal(feedbackMeta({ ...feedback, threads: [thread(feedback, 2)] }, 0), "1 thread")
})

test("a thread opens its compare's review at its lines, or Source", async () => {
  const feedback = await fixture()
  assert.deepEqual(threadRoute("/p", thread(feedback, 1)), { search: { project: "/p", review: "working" }, hash: "f=code/main.go&R7" })
  assert.deepEqual(threadRoute("/p", thread(feedback, 2)), {
    search: { project: "/p", review: "branch", base: "main", head: "feature/greeting" }, hash: "f=code/app.js&R4-R5",
  })
  assert.equal(threadRoute("/p", thread(feedback, 3)), null)
  // Visual threads open in place.
  assert.equal(threadRoute("/p", thread(feedback, 5)), null)
  // Thread 4 was written on a whole file in Source.
  assert.deepEqual(threadRoute("/p", thread(feedback, 4)), { search: { project: "/p", path: "guides/getting-started.md" }, hash: "" })
  const fileInReview = { ...codeThread(feedback, 4), anchor: { ...codeThread(feedback, 4).anchor, compare: codeThread(feedback, 1).anchor.compare } }
  assert.deepEqual(threadRoute("/p", fileInReview), { search: { project: "/p", review: "working" }, hash: "f=guides/getting-started.md" })
  const old = { ...thread(feedback, 1), location: { state: "anchored" as const, path: "code/main.go", side: "old" as const, lines: [3, 4] } }
  assert.equal(threadRoute("/p", old)?.hash, "f=code/main.go&L3-L4")
  const { compare: _compare, ...sourceAnchor } = codeThread(feedback, 1).anchor
  assert.deepEqual(threadRoute("/p", { ...thread(feedback, 1), anchor: sourceAnchor }), { search: { project: "/p", path: "code/main.go" }, hash: "L7" })
})

test("compares round-trip between reviews and the contract", () => {
  const hash = "3577ec6f1d2e4b8a9c0d7e6f5a4b3c2d1e0f9a8b"
  for (const compare of [
    { kind: "working" as const },
    { kind: "branch" as const, base: "main", head: "", uncommitted: true },
    { kind: "branch" as const, base: "", head: "feature", uncommitted: false },
    { kind: "commit" as const, hash },
    { kind: "range" as const, from: hash, to: hash },
  ]) {
    assert.deepEqual(reviewCompareOf(feedbackCompare(compare)), compare)
  }
  assert.deepEqual(feedbackCompare({ kind: "branch", base: "", head: "", uncommitted: false }), { kind: "branch", uncommitted: false })
  assert.equal(reviewCompareOf({ kind: "commit", commit: "abc", uncommitted: false }), null)
  const anchor = { path: "a.go", side: "new" as const, lines: [1, 2] as const, compare: feedbackCompare({ kind: "working" }) }
  assert.equal(anchorKey(anchor), anchorKey({ ...anchor }))
  assert.notEqual(anchorKey(anchor), anchorKey({ ...anchor, compare: null }))
  assert.notEqual(anchorKey(anchor), anchorKey({ ...anchor, side: "old" }))
  assert.equal(anchorLabel(anchor), "a.go:1-2")
  assert.equal(anchorLabel({ ...anchor, side: "old", lines: [3, 3] }), "a.go:3 (old)")
  assert.equal(anchorLabel({ ...anchor, lines: null }), "a.go")
})

test("route ids are fb- and six lowercase letters or digits", () => {
  assert.equal(routeFeedback("fb-3k2q8m"), "fb-3k2q8m")
  assert.equal(routeFeedback("fb-018abc"), "fb-018abc")
  for (const value of ["fb-3K2Q8M", "fb-3k2q8", "fb-3k2q8m1", "fb-3k2q8_", "fb-3k2q8m\n", 3, undefined]) assert.equal(routeFeedback(value), undefined)
})

test("thread routes are positive integers, and a visual thread routes its screen tab", () => {
  assert.equal(routeThread(5), 5)
  assert.equal(routeThread("12"), 12)
  for (const value of [0, -1, 1.5, "0", "05", "5x", "", Number.MAX_SAFE_INTEGER + 1, null, undefined]) assert.equal(routeThread(value), undefined, String(value))
  assert.deepEqual(screenRoute("/home/user/markdown", "fb-3k2q8m", 5), { search: { project: "/home/user/markdown", fb: "fb-3k2q8m", thread: 5 }, hash: "" })
})

test("Copy Prompt names the CLI's commands and flags, and HTTP only for http origins", () => {
  const input = { origin: "http://127.0.0.1:8080", project: "/home/user/markdown", id: "fb-3k2q8m", branch: "feature/greeting", place: localPlace }
  assert.equal(feedbackPrompt(input), `Address review feedback fb-3k2q8m on branch feature/greeting in /home/user/markdown.
Read the threads waiting on you: zero feedback show fb-3k2q8m
(--json for structure, --all for every thread).
For each thread, make the change, then reply:
  zero feedback reply fb-3k2q8m <thread> -m "<what you changed>" --resolve
Decline with --wontfix -m "<why>", or ask a question with -m "<question>" and no status.
To raise something new: zero feedback comment fb-3k2q8m --path <path> --lines <start>-<end> -m "<text>"
After each round of replies, run zero feedback wait fb-3k2q8m: it returns with the next comments (allow it 10 minutes, or pass --timeout 2m; exit 2 means nothing yet, run it again). Keep going until I stop you.
Without the zero CLI: GET http://127.0.0.1:8080/api/feedback?project=%2Fhome%2Fuser%2Fmarkdown&id=fb-3k2q8m
and reply with POST http://127.0.0.1:8080/api/feedback-messages, JSON {"project","id","thread","body","status","author":"agent"}.
`)
  for (const origin of ["zero://local", null]) {
    const prompt = feedbackPrompt({ ...input, origin })
    assert.ok(!prompt.includes("Without the zero CLI"))
    assert.ok(!prompt.includes("/api/"))
  }
  assert.ok(feedbackPrompt({ ...input, branch: "" }).startsWith("Address review feedback fb-3k2q8m on a detached HEAD in"))

  // Every subcommand and flag the prompt names is one `zero feedback` takes
  // (decisions 0120, 0198): show [--json --all], reply (-m, --resolve,
  // --wontfix), comment (--path, --lines, -m), wait (--timeout).
  const commands = feedbackPrompt(input).match(/zero feedback \w+/g) ?? []
  assert.deepEqual([...new Set(commands)], ["zero feedback show", "zero feedback reply", "zero feedback comment", "zero feedback wait"])
  const flags = new Set(feedbackPrompt(input).match(/(?<![\w-])--?[a-z]+/g) ?? [])
  assert.deepEqual([...flags].sort(), ["--all", "--json", "--lines", "--path", "--resolve", "--timeout", "--wontfix", "-m"])
})

// A remote or sandbox project's prompt says where to run first, offers no
// HTTP (the origin needs the page's credentials), and runs zero as it is
// found there (decision 0187).
test("Copy Prompt names the machine the agent runs on when the project is not local", () => {
  const input = { origin: "https://devbox:7971", project: "/home/dev/app", id: "fb-3k2q8m", branch: "main" }
  const remote = feedbackPrompt({ ...input, place: { place: "remote", host: "devbox" } })
  assert.equal(remote.split("\n")[0], "Run this on devbox, the machine that serves this project: the files and zero are there, not on the reviewer's computer.")
  assert.ok(remote.includes("\nAddress review feedback fb-3k2q8m on branch main in /home/dev/app.\n"))
  assert.ok(remote.includes("zero feedback show fb-3k2q8m"))
  assert.ok(!remote.includes("/api/"), "a remote origin takes no HTTP from the agent")
  assert.ok(feedbackPrompt({ ...input, place: { place: "remote", host: "" } }).startsWith("Run this on the machine that serves this project:"))

  const sandbox = feedbackPrompt({ ...input, origin: null, place: { place: "sandbox", host: "3f2a9c1d7e4b" } })
  assert.ok(sandbox.startsWith(`Run this inside the sandbox (3f2a9c1d7e4b) that serves this project, where zero is ${sandboxZero}.\nFrom its host instead, prefix each command with: docker exec <container>\n`))
  const commands = sandbox.match(/\S*zero feedback \w+/g) ?? []
  assert.deepEqual([...new Set(commands)], [`${sandboxZero} feedback show`, `${sandboxZero} feedback reply`, `${sandboxZero} feedback comment`, `${sandboxZero} feedback wait`])
})

test("Copy Thread for Agent leads the thread's Markdown with how to reply", async () => {
  const feedback = await fixture()
  const prompt = threadPrompt(feedback, thread(feedback, 1))
  assert.equal(prompt.split("\n")[0], 'Feedback fb-3k2q8m thread 1 on branch feature/greeting in /home/user/markdown. Reply with: zero feedback reply fb-3k2q8m 1 -m "…" [--resolve | --wontfix]')
  assert.ok(threadPrompt({ ...feedback, branch: "" }, thread(feedback, 1)).startsWith("Feedback fb-3k2q8m thread 1 on a detached HEAD in /home/user/markdown."))
  assert.ok(prompt.includes("## Thread 1 · open · code/main.go:7\n```go\n"))
  const remote = threadPrompt(feedback, thread(feedback, 1), { place: "remote", host: "devbox" }).split("\n")
  assert.ok(remote[0]?.startsWith("Run this on devbox,"))
  assert.equal(remote[1], prompt.split("\n")[0])
  const sandbox = threadPrompt(feedback, thread(feedback, 1), { place: "sandbox", host: "" })
  assert.ok(sandbox.includes(`Reply with: ${sandboxZero} feedback reply fb-3k2q8m 1 `))
})

test("times read in UTC to the minute", () => {
  assert.equal(utcTime("2026-11-10T09:12:59Z"), "2026-11-10 09:12 UTC")
  assert.equal(utcTime("2026-11-10T20:12:00+11:00"), "2026-11-10 09:12 UTC")
  assert.equal(utcTime("not a time"), "not a time")
})

// A copied prompt waits for the agent's next message anywhere in the
// feedback (decision 0203).
test("the agent has replied once it writes past the count taken at copy", async () => {
  const feedback = await fixture()
  const replies = agentReplies(feedback)
  assert.equal(repliedSince(replies, feedback), false)
  const withMessage = (author: FeedbackAuthor): Feedback => feedback.threads.length === 0 ? feedback : {
    ...feedback,
    threads: feedback.threads.map((entry, index) => index === 0
      ? { ...entry, messages: [...entry.messages, { number: entry.messages.length + 1, author, body: "Done.", bodyHTML: "<p>Done.</p>", createdAt: "2026-12-06T00:00:00Z" }] }
      : entry),
  }
  assert.ok(feedback.threads.length > 0)
  assert.equal(repliedSince(replies, withMessage("agent")), true)
  assert.equal(repliedSince(replies, withMessage("user")), false)
})
