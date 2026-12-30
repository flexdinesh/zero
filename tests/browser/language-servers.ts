import type { Page } from "@playwright/test"

// allowLanguageServers starts a page with language servers on in every
// project, unless the test stored settings: by default each project asks for
// trust first (decision 0218).
export async function allowLanguageServers(page: Page) {
  await page.addInitScript(() => {
    if (localStorage.getItem("zero-settings") === null) localStorage.setItem("zero-settings", JSON.stringify({ languageServers: "on" }))
  })
}
