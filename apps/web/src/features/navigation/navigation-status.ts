import { formatBytes } from "../../lib/format-bytes.ts"
import type { LanguageServerSetting } from "../../settings/settings.ts"
import type { LanguageServerStatus, NavigationStatus } from "@zero/contracts"

function sameStrings(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  return left === right || (left !== undefined && right !== undefined && left.length === right.length && left.every((value, index) => value === right[index]))
}

// Compare the complete wire value: memory, capabilities and install advice
// belong to the status panel even when command eligibility stays unchanged.
export function sameNavigationStatus(left: NavigationStatus | null, right: NavigationStatus | null): boolean {
  if (left === right) return true
  if (!left || !right || left.supported !== right.supported || left.enabled !== right.enabled || left.eligible !== right.eligible || left.reason !== right.reason) return false
  const a = left.server
  const b = right.server
  if (a === b) return true
  if (!a || !b) return false
  return a.name === b.name && a.language === b.language && a.state === b.state && a.message === b.message
    && a.docs === b.docs && a.memory === b.memory && a.idleMinutes === b.idleMinutes
    && (a.capabilities === b.capabilities || (a.capabilities !== null && b.capabilities !== null
      && a.capabilities.definition === b.capabilities.definition && a.capabilities.references === b.capabilities.references))
    && a.install.length === b.install.length && a.install.every((install, index) => {
      const other = b.install[index]
      return other !== undefined && install.label === other.label && install.command === other.command && install.docs === other.docs
        && sameStrings(install.prerequisites, other.prerequisites)
    })
}

// LanguageServerAccess is whether navigation in a project may start language
// servers: "ask" waits for the user to trust the project (decision 0218).
export type LanguageServerAccess = "allowed" | "ask" | "off"

export function languageServerAccess(setting: LanguageServerSetting, trusted: boolean): LanguageServerAccess {
  switch (setting) {
    case "on": return "allowed"
    case "off": return "off"
    case "ask": return trusted ? "allowed" : "ask"
  }
}

// asksForTrust reports a file whose navigation only waits for trust: one the
// server cannot navigate has nothing to ask about.
export function asksForTrust(status: NavigationStatus | null, access: LanguageServerAccess): boolean {
  return access === "ask" && status !== null && status.supported && status.eligible
}

// LANGUAGE_SERVER_HEADER opts a navigation request into language servers. A
// header, not a query parameter, so other sites cannot start servers.
export const LANGUAGE_SERVER_HEADER = "X-Zero-Language-Servers"

export function navigationStatusQuery(project: string, path: string, refresh: boolean): string {
  const query = new URLSearchParams({ project, path })
  if (refresh) query.set("refresh", "1")
  return query.toString()
}

// providerLabel keeps availability visible beside every text language.
export function providerLabel(status: NavigationStatus | null, access: LanguageServerAccess): string {
  if (!status) return "LSP unknown"
  if (!status.supported) return "LSP unavailable"
  if (access === "off") return "LSP off"
  if (!status.enabled && !status.eligible) return "LSP unavailable"
  if (asksForTrust(status, access) && status.server?.state !== "missing") return "LSP not trusted"
  switch (status.server?.state) {
    case "missing": return "LSP missing"
    case "stopped": return "LSP available"
    case "starting": return "LSP starting…"
    case "ready": return "LSP ready"
    case "failed": return "LSP failed"
    default: return "LSP unavailable"
  }
}

// serverSummary explains a language server's state in a sentence.
export function serverSummary(server: LanguageServerStatus, enabled: boolean): string {
  switch (server.state) {
    case "missing":
      return `${server.name} is not installed.`
    case "stopped":
      return enabled ? `${server.name} starts on the next navigation.` : `${server.name} is installed.`
    case "starting":
      return `${server.name} is starting.`
    case "ready":
      return server.memory > 0 ? `${server.name} is running, using ${formatBytes(server.memory)}.` : `${server.name} is running.`
    case "failed":
      return server.message ? `${server.name} failed: ${server.message}` : `${server.name} failed.`
  }
}

// pollsServer reports whether a status changes on its own: a running
// server's memory and idle stop, or a start in progress.
export function pollsServer(status: NavigationStatus | null): boolean {
  return status !== null && status.enabled && (status.server?.state === "starting" || status.server?.state === "ready")
}
