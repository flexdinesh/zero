import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { isChangesResponse, isCommitState, type CommitState } from "@zero/contracts"
import { deleteJSON, failureReason, fetchJSON, isAbort, postJSON, RequestError } from "../../api/http.ts"
import { projectUrl } from "../../api/project-url.ts"
import { sentence } from "../../api/source-control-messages.ts"
import { commitDraft, updateCommitDraft } from "./commit-draft.ts"
import { holdsMessage, stageBlocked, stagingOf, type PendingStages } from "./commit-model.ts"
import type { Changes } from "./use-changes.ts"

const pollInterval = 1000
const nonePending: PendingStages = new Map()
const describe = (failure: Parameters<typeof failureReason>[0]) => sentence(failureReason(failure))

function message(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong."
}

interface CommittingOptions {
  // active reads the state while the change list or its review shows.
  active: boolean
  changes: Changes
  // onCommitted follows every commit and undo; it must be stable.
  onCommitted(): void
}

// useCommitting owns a project's index and commits (decision 0209). Stage
// requests run one after another and show at once; a commit waits for them,
// and one that outlives its request is polled until it ends.
export function useCommitting(project: string, { active, changes, onCommitted }: CommittingOptions) {
  const [state, setState] = useState<CommitState | null>(null)
  const [pending, setPending] = useState(nonePending)
  const [sending, setSending] = useState(false)
  // stageError and commitError are failures the state does not hold: a
  // refused request, or no answer.
  const [stageError, setStageError] = useState("")
  const [commitError, setCommitError] = useState("")
  const { apply, read, refresh, result } = changes
  const repository = result?.repository ?? false

  const latest = useRef<CommitState | null>(null)
  const revision = useRef("")
  useLayoutEffect(() => { revision.current = result?.stagedRevision ?? "" }, [result])
  const seen = useRef<number | null>(null)
  const busy = useRef(false)
  // sent is set from a commit's request until it ends: the message is locked.
  const sent = useRef(false)

  // receive takes a state, and empties the draft its commit took.
  const receive = useCallback((next: CommitState) => {
    const wasRunning = latest.current?.running ?? false
    latest.current = next
    setState(next)
    const ended = next.last && next.last.id !== seen.current ? next.last : null
    if (ended) {
      seen.current = ended.id
      const taken = sent.current || holdsMessage(next.message, commitDraft(project).message)
      sent.current = false
      if (ended.outcome === "committed" && taken) updateCommitDraft(project, { message: "", amend: "" })
    }
    if (wasRunning && !next.running) onCommitted()
  }, [onCommitted, project])

  const reading = useRef<AbortController | null>(null)
  const readState = useCallback(() => {
    reading.current?.abort()
    const current = new AbortController()
    reading.current = current
    fetchJSON(projectUrl("/api/commit", project), { signal: current.signal }, isCommitState, describe).then((next) => {
      if (reading.current === current && !busy.current) receive(next)
    }, (error: unknown) => {
      // The change list reports an unreachable server.
      if (!isAbort(error) && latest.current?.running) setState((previous) => previous && { ...previous })
    })
  }, [project, receive])
  useEffect(() => () => reading.current?.abort(), [])
  useEffect(() => {
    if (active && repository && project) readState()
  }, [active, project, read, readState, repository])

  const running = state?.running ?? false
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(readState, pollInterval)
    return () => clearTimeout(timer)
  }, [readState, running, state])

  const queue = useRef<Promise<void>>(Promise.resolve())
  const request = useCallback((paths: readonly string[], all: boolean, stage: boolean) => {
    const token = new Map(paths.map((path): [string, boolean] => [path, stage]))
    setPending((previous) => new Map([...previous, ...token]))
    setStageError("")
    queue.current = queue.current.then(async () => {
      try {
        const next = await postJSON("/api/stage", { project, paths: all ? [] : paths, all, stage }, {}, isChangesResponse, describe)
        revision.current = next.stagedRevision
        apply(next)
      } catch (error: unknown) {
        setStageError(message(error))
        refresh()
      } finally {
        // A later request for a path keeps its own mark.
        setPending((previous) => {
          const kept = new Map([...previous].filter(([path, wanted]) => token.get(path) !== wanted))
          return kept.size === previous.size ? previous : kept
        })
      }
    })
  }, [apply, project, refresh])

  const stage = useCallback((paths: readonly string[], on: boolean) => { if (paths.length) request(paths, false, on) }, [request])
  const stageAll = useCallback((on: boolean) => {
    if (result) request([...result.files, ...on ? [] : result.stagedOnly].map((file) => file.path), true, on)
  }, [request, result])

  // send runs one write at a time and takes the state it answers.
  const send = useCallback(async (write: () => Promise<CommitState>) => {
    if (busy.current) return false
    busy.current = true
    setSending(true)
    setCommitError("")
    try {
      await queue.current
      const next = await write()
      receive(next)
      // A running commit reports when it ends.
      if (!next.running) onCommitted()
      return true
    } catch (error: unknown) {
      sent.current = false
      setCommitError(message(error))
      if (error instanceof RequestError && error.failure.kind === "rejected") refresh()
      return false
    } finally {
      busy.current = false
      setSending(false)
    }
  }, [onCommitted, receive, refresh])

  const commit = useCallback(() => {
    const draft = commitDraft(project)
    void send(() => {
      const head = latest.current?.head ?? ""
      sent.current = true
      return postJSON("/api/commit", {
        project, message: draft.message, head, stagedRevision: revision.current,
        amend: draft.amend !== "" && draft.amend === head, signOff: draft.signOff,
      }, {}, isCommitState, describe)
    })
  }, [project, send])

  const dismissError = useCallback(() => {
    setCommitError("")
    setStageError("")
  }, [])

  const cancel = useCallback(() => {
    deleteJSON(projectUrl("/api/commit", project), {}, isCommitState, describe).then(receive, (error: unknown) => setCommitError(message(error)))
  }, [project, receive])

  // undo takes the commit back and its message with it, unless another one
  // is being written.
  const undo = useCallback((hash: string) => {
    const undone = latest.current?.message ?? ""
    void send(() => postJSON("/api/undo-commit", { project, hash }, {}, isCommitState, describe)).then((done) => {
      if (done && !commitDraft(project).message.trim()) updateCommitDraft(project, { message: undone })
    })
  }, [project, send])

  const staging = useMemo(() => stagingOf(result, pending), [pending, result])
  const blocked = stageBlocked(state)
  return useMemo(() => ({
    state, staging, sending, stageError, commitError, stageBlocked: blocked, stage, stageAll, commit, cancel, undo, dismissError,
  }), [blocked, cancel, commit, commitError, dismissError, sending, stage, stageAll, stageError, staging, state, undo])
}

export type CommittingState = ReturnType<typeof useCommitting>
