import assert from "node:assert/strict"
import test from "node:test"

import type { LanguageServerStatus, NavigationStatus } from "@zero/contracts"
import { asksForTrust, languageServerAccess, navigationStatusQuery, pollsServer, providerLabel, sameNavigationStatus } from "./navigation-status.ts"

const gopls: LanguageServerStatus = {
  name: "gopls",
  language: "Go",
  state: "stopped",
  message: "",
  install: [],
  docs: "",
  memory: 0,
  idleMinutes: 10,
  capabilities: null,
}

function status(overrides: Partial<LanguageServerStatus>, enabled = true): NavigationStatus {
  return { supported: true, enabled, eligible: true, reason: "", server: { ...gopls, ...overrides } }
}

test("status polls only while a server starts or runs", () => {
  assert.equal(pollsServer(null), false)
  assert.equal(pollsServer(status({ state: "ready" })), true)
  assert.equal(pollsServer(status({ state: "starting" })), true)
  assert.equal(pollsServer(status({ state: "stopped" })), false)
  assert.equal(pollsServer(status({ state: "ready" }, false)), false)
})

test("status queries ask for a refresh only on Check again", () => {
  assert.equal(navigationStatusQuery("/p", "a.go", false), "project=%2Fp&path=a.go")
  assert.equal(navigationStatusQuery("/p", "a.go", true), "project=%2Fp&path=a.go&refresh=1")
})

test("navigation equality retains all status and server information", () => {
  const original = status({ state: "ready", capabilities: { definition: true, references: true },
    install: [{ label: "npm", command: "npm install", docs: "https://example.test", prerequisites: ["node", "npm"] }] })
  assert.equal(sameNavigationStatus(original, structuredClone(original)), true)
  assert.equal(sameNavigationStatus(null, null), true)
  assert.equal(sameNavigationStatus(original, null), false)
  assert.equal(sameNavigationStatus(null, original), false)
  for (const change of [
    { supported: false }, { enabled: false }, { eligible: false }, { reason: "Blocked" }, { server: null },
  ]) assert.equal(sameNavigationStatus(original, { ...original, ...change }), false)
  const server = original.server
  assert.ok(server)
  const changes: Partial<LanguageServerStatus>[] = [
    { name: "other" }, { language: "other" }, { state: "starting" }, { state: "failed" }, { state: "stopped" },
    { message: "Failed" }, { docs: "https://other.test" }, { memory: 100 }, { idleMinutes: 5 },
    { capabilities: null }, { capabilities: { definition: false, references: true } },
    { capabilities: { definition: true, references: false } }, { install: [] },
    { install: [{ label: "other", command: "npm install", docs: "https://example.test", prerequisites: ["node", "npm"] }] },
    { install: [{ label: "npm", command: "other", docs: "https://example.test", prerequisites: ["node", "npm"] }] },
    { install: [{ label: "npm", command: "npm install", docs: "other", prerequisites: ["node", "npm"] }] },
    { install: [{ label: "npm", command: "npm install", docs: "https://example.test", prerequisites: ["npm", "node"] }] },
    { install: [{ label: "npm", command: "npm install", docs: "https://example.test" }] },
  ]
  for (const change of changes) assert.equal(sameNavigationStatus(original, { ...original, server: { ...server, ...change } }), false)
})

test("servers start in trusted projects, or wherever the setting says", () => {
  assert.equal(languageServerAccess("ask", false), "ask")
  assert.equal(languageServerAccess("ask", true), "allowed")
  assert.equal(languageServerAccess("on", false), "allowed")
  assert.equal(languageServerAccess("on", true), "allowed")
  // Off wins over trust given earlier.
  assert.equal(languageServerAccess("off", true), "off")
  assert.equal(languageServerAccess("off", false), "off")
})

test("only a file that navigation can serve asks for trust", () => {
  const waiting = status({}, false)
  assert.equal(asksForTrust(waiting, "ask"), true)
  assert.equal(asksForTrust(waiting, "allowed"), false)
  assert.equal(asksForTrust(waiting, "off"), false)
  assert.equal(asksForTrust(null, "ask"), false)
  assert.equal(asksForTrust({ ...waiting, supported: false }, "ask"), false)
  // A view only server starts none, so trust changes nothing.
  assert.equal(asksForTrust({ ...waiting, eligible: false, reason: "View only." }, "ask"), false)
})

test("the provider label says why nothing runs", () => {
  const waiting = status({}, false)
  assert.equal(providerLabel(null, "ask"), "LSP unknown")
  assert.equal(providerLabel(waiting, "ask"), "LSP not trusted")
  assert.equal(providerLabel(waiting, "off"), "LSP off")
  assert.equal(providerLabel(status({ state: "missing" }, false), "ask"), "LSP missing")
  assert.equal(providerLabel({ ...waiting, eligible: false }, "ask"), "LSP unavailable")
  assert.equal(providerLabel({ ...waiting, eligible: false }, "allowed"), "LSP unavailable")
  assert.equal(providerLabel(status({}), "allowed"), "LSP available")
})
