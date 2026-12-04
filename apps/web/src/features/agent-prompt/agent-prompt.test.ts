import assert from "node:assert/strict"
import test from "node:test"

import { localPlace, type AgentPlace } from "../../lib/agent-place.ts"
import { promptActionLabel, promptActionTitle, promptButtonText, promptButtonTitle, promptCopied } from "./agent-prompt.ts"

const remote: AgentPlace = { place: "remote", host: "devbox" }
const sandbox: AgentPlace = { place: "sandbox", host: "3f2a9c1d7e4b" }
const threads = (where: string) => `send your agent${where ? ` ${where}` : ""} to these threads`

// Every view says Copy Prompt; only a project that is not local names the
// machine (decisions 0187, 0202).
test("Copy Prompt names the machine only when the project is not local", () => {
  assert.deepEqual([localPlace, remote, sandbox].map(promptActionLabel), ["Copy Prompt", "Copy Prompt for devbox", "Copy Prompt for sandbox 3f2a9c1d7e4b"])
  assert.deepEqual([localPlace, remote, sandbox].map((place) => promptButtonText(place, "idle")), ["Copy prompt", "Copy prompt for devbox", "Copy prompt for sandbox 3f2a9c1d7e4b"])
})

test("the tooltip says what the prompt has the agent do, and where", () => {
  assert.equal(promptActionTitle(localPlace, "idle", threads), "Copy Prompt: send your agent to these threads")
  assert.equal(promptActionTitle(remote, "idle", threads), "Copy Prompt: send your agent on devbox to these threads")
  assert.equal(promptActionTitle(sandbox, "idle", threads), "Copy Prompt: send your agent in the sandbox to these threads")
})

test("a copy reports itself, and says where to paste it for an agent elsewhere", () => {
  assert.deepEqual([promptButtonText(remote, "copied"), promptButtonText(remote, "failed")], ["Copied", "Copy failed"])
  assert.equal(promptCopied(localPlace), "Prompt copied")
  assert.equal(promptCopied(remote), "Copied: paste into your agent on devbox")
  assert.equal(promptActionTitle(localPlace, "copied", threads), "Copy Prompt: send your agent to these threads")
  assert.equal(promptActionTitle(remote, "copied", threads), "Copied: paste into your agent on devbox")
  assert.equal(promptActionTitle(remote, "failed", threads), "Copy failed")
  assert.equal(promptButtonTitle(localPlace, "copied"), undefined)
  assert.equal(promptButtonTitle(remote, "copied"), "Copied: paste into your agent on devbox")
  assert.equal(promptButtonTitle(remote, "idle", "Comment on code first"), "Comment on code first")
})
