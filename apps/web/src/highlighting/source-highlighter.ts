import { highlightsOnMainThread } from "./highlight-thread.ts"
import { loadHighlights } from "./highlights-loader.ts"
import { isRecord } from "../api/http.ts"
import { highlightLines, highlightRuns, isSyntaxRuns, type SyntaxRun } from "./syntax-highlight.ts"

// HighlightOutput is what a request returns: escaped HTML per row (Source,
// Format, fences), or runs per row (the editor, decision 0196).
export type HighlightOutput = "html" | "runs"

export interface HighlightWorker extends EventTarget {
  postMessage(message: { type: "highlight"; requestId: number; source: string; language: string; output?: HighlightOutput }): void
  terminate(): void
}

function isLines(value: unknown): value is string[] | null {
  return value === null || (Array.isArray(value) && value.every((line) => typeof line === "string"))
}

// createSourceHighlighter highlights Source and Format text: small text on
// the main thread, larger text in one lazily created worker (decision 0029).
// Results are escaped HTML or runs per viewer row, or null for plain text.
// Aborted requests discard their reply.
export function createSourceHighlighter(createWorker: () => HighlightWorker) {
  let worker: HighlightWorker | undefined
  let nextRequestId = 0
  const pending = new Map<number, (lines: unknown) => void>()

  const onMessage = (event: Event): void => {
    if (event.target !== worker || !(event instanceof MessageEvent) || !isRecord(event.data)) return
    const { requestId, lines } = event.data
    const resolve = typeof requestId === "number" ? pending.get(requestId) : undefined
    if (!resolve || typeof requestId !== "number") return
    pending.delete(requestId)
    resolve(lines)
  }

  // A failed worker leaves its text plain; the next request starts a new one.
  const onError = (event: Event): void => {
    if (event.target !== worker) return
    release()
  }

  function release(): void {
    worker?.removeEventListener("message", onMessage)
    worker?.removeEventListener("error", onError)
    worker?.removeEventListener("messageerror", onError)
    worker?.terminate()
    worker = undefined
    const released = [...pending.values()]
    pending.clear()
    for (const resolve of released) resolve(null)
  }

  function inWorker(source: string, language: string, signal: AbortSignal, output: HighlightOutput): Promise<unknown> {
    const requestId = ++nextRequestId
    return new Promise((resolve) => {
      const onAbort = (): void => {
        if (pending.delete(requestId)) resolve(null)
      }
      pending.set(requestId, (lines) => {
        signal.removeEventListener("abort", onAbort)
        resolve(lines)
      })
      signal.addEventListener("abort", onAbort, { once: true })
      try {
        if (!worker) {
          worker = createWorker()
          worker.addEventListener("message", onMessage)
          worker.addEventListener("error", onError)
          worker.addEventListener("messageerror", onError)
        }
        worker.postMessage(output === "html" ? { type: "highlight", requestId, source, language } : { type: "highlight", requestId, source, language, output })
      } catch {
        pending.delete(requestId)
        signal.removeEventListener("abort", onAbort)
        resolve(null)
      }
    })
  }

  async function highlight(source: string, language: string, signal: AbortSignal, thread: "auto" | "worker" = "auto"): Promise<string[] | null> {
    if (signal.aborted) return null
    if (thread === "worker" || !highlightsOnMainThread(source.length)) {
      const lines = await inWorker(source, language, signal, "html")
      return isLines(lines) ? lines : null
    }
    const highlights = await loadHighlights()
    return highlights && !signal.aborted ? highlightLines(highlights, source, language) : null
  }

  // runs highlights the editor's text as runs per row, where Source would
  // highlight it (decision 0196).
  async function runs(source: string, language: string, signal: AbortSignal): Promise<(SyntaxRun[] | null)[] | null> {
    if (signal.aborted) return null
    if (!highlightsOnMainThread(source.length)) {
      const rows = await inWorker(source, language, signal, "runs")
      return isSyntaxRuns(rows) ? rows : null
    }
    const highlights = await loadHighlights()
    return highlights && !signal.aborted ? highlightRuns(highlights, source, language) : null
  }

  return { highlight, runs, release }
}
