import type { KeyboardEvent } from "react"

const mac = typeof navigator !== "undefined" && navigator.platform.includes("Mac")

// sendKeys names the shortcut that sends a message or makes a commit.
export const sendKeys = mac ? "⌘↵" : "Ctrl+Enter"

// isSendKey is Cmd/Ctrl+Enter.
export function isSendKey(event: KeyboardEvent): boolean {
  return event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing
}
