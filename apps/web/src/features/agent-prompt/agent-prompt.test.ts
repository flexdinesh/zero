import assert from "node:assert/strict"
import test from "node:test"

import { localPlace, type AgentPlace } from "../../lib/agent-place.ts"
import {
  agentExamples, machineExplanation, machineNote, pasteStep, promptActionLabel, promptActionTitle, promptButtonText, promptButtonTitle, promptCopied,
  teachingFlow,
} from "./agent-prompt.ts"

const remote: AgentPlace = { place: "remote", host: "devbox" }
const sandbox: AgentPlace = { place: "sandbox", host: "3f2a9c1d7e4b" }
const threads = (where: string) => `send your agent${where ? ` ${where}` : ""} to these threads`

// Every view says Copy Prompt; only a project that is not local names the
// machine (decisions 0187, 0202).
test("Copy Prompt names the machine only when the project is not local", () => {
  assert.deepEqual([localPlace, remote, sandbox].map(promptActionLabel), ["Copy Prompt", "Copy Prompt for devbox", "Copy Prompt for sandbox 3f2a9c1d7e4b"])
  assert.deepEqual([localPlace, remote, sandbox].map((place) => promptButtonText(place, "idle")), ["Copy prompt", "Copy prompt for devbox", "Copy prompt for sandbox 3f2a9c1d7e4b"])
})

// The tooltip also says what the named machine is (decision 0203).
test("the tooltip says what the prompt has the agent do, where, and what that machine is", () => {
  assert.equal(promptActionTitle(localPlace, "idle", threads), "Copy Prompt: send your agent to these threads")
  assert.equal(promptActionTitle(remote, "idle", threads), "Copy Prompt: send your agent on devbox to these threads. devbox is the machine serving this project.")
  assert.equal(promptActionTitle(sandbox, "idle", threads), "Copy Prompt: send your agent in the sandbox to these threads. The sandbox 3f2a9c1d7e4b serves this project.")
})

test("a copy reports itself, and says where to paste it", () => {
  assert.deepEqual([promptButtonText(remote, "copied"), promptButtonText(remote, "failed")], ["Copied to clipboard", "Copy failed"])
  assert.equal(promptCopied(localPlace), "Prompt copied: paste into your coding agent")
  assert.equal(promptCopied(remote), "Copied: paste into your agent on devbox")
  assert.equal(promptActionTitle(remote, "copied", threads), "Copied: paste into your agent on devbox")
  assert.equal(promptActionTitle(remote, "failed", threads), "Copy failed")
  assert.equal(promptButtonTitle(localPlace, "copied"), undefined)
  assert.equal(promptButtonTitle(remote, "copied"), "Copied: paste into your agent on devbox")
  assert.equal(promptButtonTitle(remote, "idle", "Comment on code first"), "Comment on code first")
})

// A new user learns which agents take the prompt and why a named machine
// runs them; a local project names no machine (decision 0203).
test("the paste step names agents, and explains a machine only when there is one", () => {
  assert.deepEqual(pasteStep(localPlace), { title: "Paste it into your coding agent", detail: `${agentExamples}.` })
  assert.deepEqual(pasteStep(remote), {
    title: "Paste it into your agent on devbox",
    detail: `${agentExamples}. devbox is the machine serving this project. The code is there, so your agent runs there too.`,
  })
  assert.equal(pasteStep(sandbox).title, "Paste it into your agent in the sandbox")
  assert.equal(machineNote({ place: "sandbox", host: "" }), "A sandbox serves this project.")
  assert.equal(machineNote({ place: "remote", host: "" }), "A remote machine serves this project.")
  assert.equal(machineExplanation(localPlace), "")
})

// Each pane's three steps run in the order the user takes them, and the
// paste step names the machine only when there is one.
test("a teaching pane's steps name where the agent runs", () => {
  assert.deepEqual(teachingFlow("walkthroughs", localPlace).map((step) => step.title), ["Copy the prompt", "Paste it into your agent", "Ask"])
  assert.deepEqual(teachingFlow("feedback", remote).map((step) => step.title), ["Comment", "Copy the prompt", "Paste it on devbox"])
  assert.equal(teachingFlow("walkthroughs", remote)[1]?.detail, `${agentExamples}.`)
  assert.equal(teachingFlow("browser", sandbox)[2]?.detail, "Copy the Feedback prompt into your agent in the sandbox.")
  assert.equal(teachingFlow("browser", localPlace)[2]?.detail, "Copy the Feedback prompt into your agent.")
})
