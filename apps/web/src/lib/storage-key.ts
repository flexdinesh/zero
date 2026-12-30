// The server stamps the shell before any module reads browser settings.
// Existing profiles and pages served directly by Vite keep the stable keys.
export const serverIdentity = typeof document !== "undefined" && document.documentElement.dataset.install === "zero-dev"
  ? "zero-dev"
  : "zero"

export function installStorageKey(suffix: string): string {
  return serverIdentity + suffix
}
