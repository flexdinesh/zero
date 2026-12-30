import { localPlace, takesHttp, whereToRun, zeroCommand, type AgentPlace } from "../../lib/agent-place.ts"

function commandNote(place: AgentPlace): string {
  if (place.place === "sandbox") return `Run commands inside the sandbox using ${zeroCommand(place)}.`
  if (place.cliName === "zero-dev") return "Commands use `zero-dev`. If installed with `--name NAME`, substitute your chosen command."
  return "Commands use the canonical `zero`; if installed as `zero-cli` or with `--name NAME`, substitute your chosen command for `zero`."
}

// agentExample is the walkthrough the copied instructions show; its fields
// must stay within the server's JSON Schema (decision 0049).
export function agentExample(project: string) {
  return {
    project,
    id: "session-refresh",
    title: "How login sessions refresh",
    summary: "From the cookie check to the retrying token refresh this branch adds.",
    open: true,
    steps: [
      { title: "What you'll see", body: "Requests carry a session cookie; when it expires, servers refresh it once before failing." },
      { title: "Every request checks the session", body: "`requireSession` runs before every handler…", file: { path: "auth/session.go", lines: [40, 58] } },
      { title: "The token at release", body: "Pinned so the story stays exact.", file: { path: "auth/token.go", lines: [12, 20], at: "a1b2c3d" } },
      { title: "Refresh now retries once", body: "The branch wraps the call in one retry…", diff: { compare: { kind: "branch", base: "main", head: "feature" }, path: "auth/refresh.go", lines: [12, 30] } },
      { title: "The old error path", body: "Removed lines count on the old side.", diff: { compare: { kind: "commit", commit: "e4f5a6b" }, path: "auth/refresh.go", side: "old", lines: [5, 9] } },
    ],
  }
}

// agentInstructions is the prompt the Walkthroughs view copies (decision
// 0049): where zero runs, how to prepare a walkthrough, its format, and
// how to publish it: the CLI first (decision 0065), then curl to origin. It
// ends with "Walk me through: " for the user's topic. An origin that is not
// http(s), such as the desktop app's zero://local, takes no HTTP
// requests, so the prompt names the CLI only; a null origin (a desktop
// window over ssh, decision 0076) is not named at all. A project that is not
// local starts with the machine to run on, offers no HTTP (the origin needs
// the page's credentials), and names zero as it runs there (decision 0187).
export function agentInstructions(origin: string | null, project: string, place: AgentPlace = localPlace): string {
  // One step per line keeps the example short enough to read.
  const { steps, ...fields } = agentExample(project)
  const example = JSON.stringify(fields, null, 2)
    .replace(/\n}$/, `,\n  "steps": [\n${steps.map((step) => `    ${JSON.stringify(step)}`).join(",\n")}\n  ]\n}`)
  const zero = zeroCommand(place)
  const http = takesHttp(place) && origin !== null && /^https?:\/\//.test(origin)
  const format = http ? `GET ${origin}/api/walkthrough-schema, or: ${zero} walkthrough schema` : `${zero} walkthrough schema`
  const fallback = http
    ? `If ${zero} isn't on PATH or lacks "walkthrough publish":

curl -q -sS -X POST -H 'Content-Type: application/json' --data @walkthrough.json ${origin}/api/walkthroughs

`
    : ""
  const responses = http ? ` Over HTTP, 201 creates, 200 replaces, the response is {"id", "url", "created"}, and a 400 lists every problem.` : ""
  return `${whereToRun(place)}Write a Zero walkthrough of the topic at the end, and publish it with zero.

${origin === null ? "" : `zero: ${origin}\n`}Project: ${project}
Publish: ${zero} walkthrough publish walkthrough.json (no server needed)
Format: ${format} (JSON Schema; authoritative if anything below is unclear)

${commandNote(place)}

## What a walkthrough is

An ordered tour: a title, an optional Markdown summary, and steps. Each step has a title, a Markdown body, and at most one target:

- none: a note, shown in the walkthrough's own tab.
- "file": {"path", "lines": [start, end]}, a line range in the working tree; add "at": "<commit>" for the file at a commit.
- "diff": {"compare", "path", "lines", "side"}, a file in a compare. compare is {"kind": "working"} (uncommitted), {"kind": "branch", "base", "head"} (a pull request), {"kind": "commit", "commit"}, or {"kind": "range", "from", "to"}. Lines count on the new side; "side": "old" points at removed lines. A diff with only "compare" opens the whole compare.

Paths are project-relative with forward slashes. Lines are 1-based and inclusive; omit "lines" to open the file without a selection. Commit hashes may be abbreviated if unique.

## Prepare it

1. Read the code first. Tell one story in reading order, not file order: a note on what I'll understand by the end, the entry point, the path through the code one idea per step, the edges (errors, limits, what changed), and optionally a closing note.
2. 5 to 15 steps. Ranges of at most about 30 lines, covering exactly the code the body talks about.
3. 40 to 120 words per body: say why and what to notice; do not restate the code. Use \`inline code\` for names.
4. Step titles are short statements ("Refresh retries once"), not labels ("refresh.go").
5. Working-tree and branch steps drift as code changes; pin a file to a commit with "at" when the story must stay exact.

## Publish it

Write the JSON to walkthrough.json, then:

${zero} walkthrough publish walkthrough.json

${fallback}\`\`\`json
${example}
\`\`\`

- Reuse "id" to revise (it replaces) rather than publishing again; omit it to derive one from the title.
- The CLI prints the url; exit 1 lists every problem.${responses}
- Give me the url; "open": true also opens it in my browser.
- Problems read "field: message", e.g. "steps[3].diff.path: is not changed in this compare". Fix them all and publish again.
- Limits: 200 steps, 200-character titles, 32 KiB per body and summary, 1 MiB per request.

Walk me through: `
}

export interface StepPromptInput {
  // origin is shareableOrigin's; null leaves the link out.
  origin: string | null
  project: string
  walkthroughId: string
  walkthroughTitle: string
  index: number
  count: number
  stepTitle: string
  // label names what the step opens (stepLabel).
  label: string
  // href is the step's route: path, search, and fragment.
  href: string
  // place is where the project is served from the page's side (decision
  // 0187); the prompt starts with the machine when it is not local.
  place?: AgentPlace
}

// stepPrompt is what a step's Copy for Agent copies (decision 0113): the
// walkthrough and step being read, what the step points at, and a link to
// it, ending with "Question: " for the user's follow-up.
export function stepPrompt({ count, href, index, label, origin, place = localPlace, project, stepTitle, walkthroughId, walkthroughTitle }: StepPromptInput): string {
  return `${whereToRun(place)}I'm reading a Zero walkthrough and have a question about one step.

Walkthrough: ${walkthroughTitle} (id ${walkthroughId})
Project: ${project}
Step ${index + 1} of ${count}: ${stepTitle}
Target: ${label}
${origin === null ? "" : `Link: ${origin}${href}\n`}
Read the code the step points at before answering. If the answer changes the walkthrough, revise it under the same id.

${commandNote(place)}

Question: `
}
