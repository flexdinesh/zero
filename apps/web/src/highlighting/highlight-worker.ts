import { loadHighlights } from "./highlights-loader.ts"
import { isRecord } from "../api/http.ts"
import { highlightLines, highlightRuns } from "./syntax-highlight.ts"

// The highlight worker tokenizes Source and Format text above the main-thread
// limit (highlight-thread.ts), so large files never block the UI.

self.addEventListener("message", (event: MessageEvent<unknown>) => {
  const message = event.data
  if (!isRecord(message) || message.type !== "highlight") return
  const { requestId, source, language, output } = message
  if (typeof requestId !== "number") return
  if (typeof source !== "string" || typeof language !== "string") {
    self.postMessage({ type: "highlighted", requestId, lines: null })
    return
  }
  void loadHighlights().then((highlights) => {
    // The editor asks for runs (decision 0196); everything else for HTML.
    const lines = !highlights ? null : output === "runs" ? highlightRuns(highlights, source, language) : highlightLines(highlights, source, language)
    self.postMessage({ type: "highlighted", requestId, lines })
  })
})
