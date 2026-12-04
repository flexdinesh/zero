// The server stamps the shell before any module reads browser settings.
// Existing profiles and pages served directly by Vite keep the stable keys.
export function installStorageKey(suffix: string): string {
  const dev = typeof document !== "undefined" && document.documentElement.dataset.install === "zero-dev"
  return (dev ? "zero-dev" : "zero") + suffix
}
