import { installStorageKey } from "../lib/storage-key.ts"

import { themeOptions } from "./theme.ts"

export const SETTINGS_STORAGE_KEY = installStorageKey("-settings")

export interface Settings {
  fontSize: number
  wordWrap: WordWrapSetting
  languageServers: LanguageServerSetting
  showWelcome: ShowWelcomeSetting
  inlineBlame: InlineBlameSetting
  notifyCommits: NotifySetting
  notifyBranches: NotifySetting
  notifyEdits: NotifySetting
  notifyWalkthroughs: NotifySetting
  notifyFeedback: NotifySetting
}

// NotifySetting chooses one kind of desktop notification (decision 0099).
export type NotifySetting = "off" | "on"
export type NotifyKey = "notifyCommits" | "notifyBranches" | "notifyEdits" | "notifyWalkthroughs" | "notifyFeedback"

export const notifyOptions: readonly { label: string; value: NotifySetting }[] = [
  { label: "Off", value: "off" },
  { label: "On", value: "on" },
]

export function isNotifySetting(value: unknown): value is NotifySetting {
  return value === "off" || value === "on"
}

export type WordWrapSetting = "off" | "on"

export const wordWrapOptions: readonly { label: string; value: WordWrapSetting }[] = [
  { label: "Off", value: "off" },
  { label: "On", value: "on" },
]

export function isWordWrapSetting(value: unknown): value is WordWrapSetting {
  return value === "off" || value === "on"
}

// ShowWelcomeSetting opens the Welcome tab when a project opens with no tabs
// (decision 0052).
export type ShowWelcomeSetting = "off" | "on"

export const showWelcomeOptions: readonly { label: string; value: ShowWelcomeSetting }[] = [
  { label: "Off", value: "off" },
  { label: "On", value: "on" },
]

export function isShowWelcomeSetting(value: unknown): value is ShowWelcomeSetting {
  return value === "off" || value === "on"
}

// InlineBlameSetting shows who last changed Source's active line after its
// text (decision 0139).
export type InlineBlameSetting = "off" | "on"

export const inlineBlameOptions: readonly { label: string; value: InlineBlameSetting }[] = [
  { label: "Off", value: "off" },
  { label: "On", value: "on" },
]

export function isInlineBlameSetting(value: unknown): value is InlineBlameSetting {
  return value === "off" || value === "on"
}

// LanguageServerSetting decides whether code navigation may start installed
// language servers, which can run code from the project: ask once per project
// (decision 0218), never, or always. Until then "on" was the default and
// never stored, so nobody chose it: only a stored "off" carries over.
export type LanguageServerSetting = "ask" | "off" | "on"

export const languageServerOptions: readonly { label: string; value: LanguageServerSetting }[] = [
  { label: "Ask", value: "ask" },
  { label: "Off", value: "off" },
  { label: "On", value: "on" },
]

export function isLanguageServerSetting(value: unknown): value is LanguageServerSetting {
  return value === "ask" || value === "off" || value === "on"
}

// SettingKey names values stored under SETTINGS_STORAGE_KEY. Theme is a
// setting too but keeps its own key (see theme.ts).
export type SettingKey = keyof Settings
export type SettingId = SettingKey | "theme"

const storedKeys: readonly SettingKey[] = [
  "fontSize",
  "wordWrap",
  "languageServers",
  "showWelcome",
  "inlineBlame",
  "notifyCommits",
  "notifyBranches",
  "notifyEdits",
  "notifyWalkthroughs",
  "notifyFeedback",
]

// The UI type scale is authored for a 13px base: explorer, tabs, and source
// text are 0.8125rem, so 1rem is 16px at the default.
export const DEFAULT_FONT_SIZE = 13
export const FONT_SIZE_MIN = 10
export const FONT_SIZE_MAX = 20

export const defaultSettings: Settings = {
  fontSize: DEFAULT_FONT_SIZE,
  wordWrap: "off",
  languageServers: "ask",
  showWelcome: "on",
  inlineBlame: "on",
  notifyCommits: "on",
  notifyBranches: "on",
  notifyEdits: "off",
  notifyWalkthroughs: "on",
  notifyFeedback: "on",
}

interface SettingBase {
  id: SettingId
  category: string
  title: string
  description: string
}

export interface NumberSettingDefinition extends SettingBase {
  kind: "number"
  min: number
  max: number
  unit: string
}

export interface SelectSettingDefinition extends SettingBase {
  kind: "select"
  options: readonly { label: string; value: string }[]
}

export type SettingDefinition = NumberSettingDefinition | SelectSettingDefinition

export const NOTIFICATIONS_CATEGORY = "Notifications"

export const settingDefinitions: readonly SettingDefinition[] = [
  {
    id: "theme",
    kind: "select",
    category: "Appearance",
    title: "Theme",
    description: "Color theme for the interface, code, and diagrams. Auto follows the operating system's light or dark mode.",
    options: themeOptions,
  },
  {
    id: "fontSize",
    kind: "number",
    category: "Appearance",
    title: "Font Size",
    description: "Base size for explorer, tab, and source text. Preview, status bar, and spacing scale with it.",
    min: FONT_SIZE_MIN,
    max: FONT_SIZE_MAX,
    unit: "px",
  },
  {
    id: "wordWrap",
    kind: "select",
    category: "Editor",
    title: "Word Wrap",
    description: "Wrap long lines to fit Source and Format by default. Use Toggle Word Wrap in the command palette to override this for the open tab.",
    options: wordWrapOptions,
  },
  {
    id: "languageServers",
    kind: "select",
    category: "Code Navigation",
    title: "Language Servers",
    description: "Use installed language servers, such as gopls and typescript-language-server, for go to definition and find references. Each starts on first use, can take hundreds of MB, and stops after 10 idle minutes. Language servers can run code from the project: Ask starts them only in projects you trust, On in every project. Off disables code navigation.",
    options: languageServerOptions,
  },
  {
    id: "showWelcome",
    kind: "select",
    category: "Workbench",
    title: "Show Welcome on Startup",
    description: "Open the Welcome tab when a project opens with no tabs to restore. Off opens the project picker on first launch instead.",
    options: showWelcomeOptions,
  },
  {
    id: "inlineBlame",
    kind: "select",
    category: "Source Control",
    title: "Inline Blame",
    description: "Show who last changed the active line in Source, and when, after its text. Hover or tap it for details.",
    options: inlineBlameOptions,
  },
  {
    id: "notifyCommits",
    kind: "select",
    category: NOTIFICATIONS_CATEGORY,
    title: "New Commits",
    description: "When a project's branch gets a new commit.",
    options: notifyOptions,
  },
  {
    id: "notifyBranches",
    kind: "select",
    category: NOTIFICATIONS_CATEGORY,
    title: "Branch Switches",
    description: "When a project checks out another branch.",
    options: notifyOptions,
  },
  {
    id: "notifyEdits",
    kind: "select",
    category: NOTIFICATIONS_CATEGORY,
    title: "File Edits",
    description: "When edits stop for 10 seconds. Keeps the project's folders watched while the window is hidden.",
    options: notifyOptions,
  },
  {
    id: "notifyWalkthroughs",
    kind: "select",
    category: NOTIFICATIONS_CATEGORY,
    title: "Walkthroughs",
    description: "When a walkthrough is published or updated.",
    options: notifyOptions,
  },
  {
    id: "notifyFeedback",
    kind: "select",
    category: NOTIFICATIONS_CATEGORY,
    title: "Feedback Replies",
    description: "When an agent replies to review feedback or starts a thread.",
    options: notifyOptions,
  },
]

// availableSettings is what this client can act on: notifications exist only in
// the desktop app.
export function availableSettings(notificationsAvailable: boolean): readonly SettingDefinition[] {
  return notificationsAvailable
    ? settingDefinitions
    : settingDefinitions.filter((definition) => definition.category !== NOTIFICATIONS_CATEGORY)
}

// The desktop app's experimental features (decision 0184) are the app's
// setting, not this page's: the app remembers the choice and reopens its
// windows. They are listed with the settings and searched like them.
export const EXPERIMENTAL_CATEGORY = "Experimental"
export const EXPERIMENTAL_TITLE = "Experimental Features"
export const EXPERIMENTAL_DESCRIPTION = "Shows features that are still being built, such as the Browser view. The app's windows reopen when this changes."

// experimentalMatches reports whether a settings search finds the
// experimental features setting.
export function experimentalMatches(query: string): boolean {
  const text = `${EXPERIMENTAL_CATEGORY} ${EXPERIMENTAL_TITLE} ${EXPERIMENTAL_DESCRIPTION} off on`.toLowerCase()
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((term) => text.includes(term))
}

// experimentalLock says why the user cannot change experimental features, or
// "" when they can: a development build and ZERO_EXPERIMENTAL decide over the
// setting.
export function experimentalLock(source: string): string {
  switch (source) {
    case "build": return "Always on in development builds."
    case "env": return "Turned on by ZERO_EXPERIMENTAL=1 in the app's environment."
    case "off": return "Turned off by ZERO_EXPERIMENTAL=0 in the app's environment."
  }
  return ""
}

// parseSettingValue accepts whole numbers, or numeric text, within the
// definition's range.
export function parseSettingValue(definition: Pick<NumberSettingDefinition, "min" | "max">, value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value
  return typeof number === "number" && Number.isInteger(number) && number >= definition.min && number <= definition.max
    ? number
    : null
}

export function parseFontSize(value: unknown): number | null {
  return parseSettingValue({ min: FONT_SIZE_MIN, max: FONT_SIZE_MAX }, value)
}

// parseSettings keeps each valid stored value and defaults the rest.
export function parseSettings(raw: string | null): Settings {
  let data: unknown = null
  try {
    data = raw === null ? null : JSON.parse(raw)
  } catch {
    return defaultSettings
  }
  const stored = typeof data === "object" && data !== null && !Array.isArray(data) ? data : {}
  const fontSize = "fontSize" in stored ? parseFontSize(stored.fontSize) : null
  const wordWrap = "wordWrap" in stored && isWordWrapSetting(stored.wordWrap)
    ? stored.wordWrap
    : defaultSettings.wordWrap
  const languageServers = "languageServers" in stored && isLanguageServerSetting(stored.languageServers)
    ? stored.languageServers
    : defaultSettings.languageServers
  const showWelcome = "showWelcome" in stored && isShowWelcomeSetting(stored.showWelcome)
    ? stored.showWelcome
    : defaultSettings.showWelcome
  const inlineBlame = "inlineBlame" in stored && isInlineBlameSetting(stored.inlineBlame)
    ? stored.inlineBlame
    : defaultSettings.inlineBlame
  const notifyCommits = "notifyCommits" in stored && isNotifySetting(stored.notifyCommits)
    ? stored.notifyCommits
    : defaultSettings.notifyCommits
  const notifyBranches = "notifyBranches" in stored && isNotifySetting(stored.notifyBranches)
    ? stored.notifyBranches
    : defaultSettings.notifyBranches
  const notifyEdits = "notifyEdits" in stored && isNotifySetting(stored.notifyEdits)
    ? stored.notifyEdits
    : defaultSettings.notifyEdits
  const notifyWalkthroughs = "notifyWalkthroughs" in stored && isNotifySetting(stored.notifyWalkthroughs)
    ? stored.notifyWalkthroughs
    : defaultSettings.notifyWalkthroughs
  const notifyFeedback = "notifyFeedback" in stored && isNotifySetting(stored.notifyFeedback)
    ? stored.notifyFeedback
    : defaultSettings.notifyFeedback
  return { fontSize: fontSize ?? DEFAULT_FONT_SIZE, wordWrap, languageServers, showWelcome, inlineBlame, notifyCommits, notifyBranches, notifyEdits, notifyWalkthroughs, notifyFeedback }
}

export function modifiedSettings(settings: Settings): SettingKey[] {
  return storedKeys.filter((key) => settings[key] !== defaultSettings[key])
}

// uiScale is the factor applied to px-sized widgets that cannot use rem.
export function uiScale(settings: Settings): number {
  return settings.fontSize / DEFAULT_FONT_SIZE
}

export function matchSettings(query: string, definitions: readonly SettingDefinition[]): readonly SettingDefinition[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean)
  return definitions.filter((definition) => {
    const options = definition.kind === "select" ? definition.options.map((option) => option.label).join(" ") : ""
    const text = `${definition.category} ${definition.title} ${definition.description} ${options}`.toLowerCase()
    return terms.every((term) => text.includes(term))
  })
}

export function readStoredSettings(): Settings {
  try {
    return parseSettings(window.localStorage.getItem(SETTINGS_STORAGE_KEY))
  } catch {
    return defaultSettings
  }
}

// storeSettings keeps only values that differ from the defaults.
export function storeSettings(settings: Settings): void {
  try {
    const modified = modifiedSettings(settings)
    if (modified.length === 0) {
      window.localStorage.removeItem(SETTINGS_STORAGE_KEY)
      return
    }
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(
      Object.fromEntries(modified.map((key) => [key, settings[key]])),
    ))
  } catch {
    // Settings still apply when storage is unavailable.
  }
}

export function applySettings(settings: Settings): void {
  document.documentElement.style.setProperty("--font-size-base", `${settings.fontSize}px`)
}

export function initializeSettings(): Settings {
  const settings = readStoredSettings()
  applySettings(settings)
  return settings
}
