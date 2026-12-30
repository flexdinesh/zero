import {
  ArrowLeftIcon, BookOpenIcon, CheckIcon, FileClockIcon, FileCodeIcon, GitCompareArrowsIcon, PresentationIcon, RefreshCwIcon, RouteIcon, StickyNoteIcon,
  Trash2Icon, XIcon,
} from "lucide-react"
import { useEffect, useMemo, useState, type ReactNode } from "react"

import { Button } from "../../components/ui/button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { ListRow } from "../../components/ui/list-row.tsx"
import { Notice, StatusMessage } from "../../components/ui/notice.tsx"
import { Step, Steps } from "../../components/ui/steps.tsx"
import { ViewHeader } from "../../components/ui/view-header.tsx"
import type { Walkthrough, WalkthroughStep } from "@zero/contracts"
import { useRovingRows } from "../../lib/use-roving-rows.ts"
import { shareableOrigin } from "../../lib/shareable-origin.ts"
import { pasteStep } from "../agent-prompt/agent-prompt.ts"
import { CopyPrompt } from "../agent-prompt/CopyPrompt.tsx"
import { useServerPlace } from "../projects/ServerPlaceProvider.tsx"
import { useViewOnly } from "../projects/ViewOnlyProvider.tsx"
import { commitAge, commitDate, type CompareContext } from "../source-control/compare.ts"
import { agentInstructions } from "./agent-instructions.ts"
import type { WalkthroughSession } from "./use-walkthrough-session.ts"
import { stepLabel, stepTarget, type StepPosition } from "./walkthrough-steps.ts"

interface WalkthroughsViewProps {
  // project is the absolute path the copied prompt publishes to.
  project: string
  session: WalkthroughSession
  context: CompareContext
  mobile: boolean
  shown: boolean
  onDismiss(): void
  // onPresent follows the walkthrough with the workspace chrome hidden.
  onPresent(): void
}

function plural(count: number, noun: string): string {
  return `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`
}

function stepIcon(step: WalkthroughStep): ReactNode {
  const target = stepTarget(step)
  if (target.kind === "file") return target.at ? <FileClockIcon aria-hidden="true" /> : <FileCodeIcon aria-hidden="true" />
  if (target.kind === "diff") return <GitCompareArrowsIcon aria-hidden="true" />
  return <StickyNoteIcon aria-hidden="true" />
}

// WalkthroughsView is the Walkthroughs activity (decision 0047): the
// project's walkthroughs, newest first, then one walkthrough's steps.
// Choosing a step opens its file or review with the narration in place.
export function WalkthroughsView({ context, mobile, onDismiss, onPresent, project, session, shown }: WalkthroughsViewProps) {
  const copy = <CopyWalkthroughPrompt project={project} />
  const close = mobile ? <IconButton label="Close walkthroughs" icon={<XIcon aria-hidden="true" />} onClick={onDismiss} /> : null
  if (!session.selectedId) {
    return (
      <div className="walkthroughs-view">
        <ViewHeader className="explorer-header sidebar-header" title="Walkthroughs" actions={<>
          {copy}
          <IconButton label="Refresh" icon={<RefreshCwIcon aria-hidden="true" />} onClick={session.list.refresh} />
          {close}
        </>} />
        <WalkthroughList session={session} project={project} shown={shown} onOpened={mobile ? onDismiss : undefined} />
      </div>
    )
  }
  return (
    <div className="walkthroughs-view">
      <ViewHeader className="explorer-header sidebar-header" title="Walkthroughs" actions={<>
        <IconButton label="All Walkthroughs" icon={<ArrowLeftIcon aria-hidden="true" />} onClick={session.close} />
        <IconButton label="Present" icon={<PresentationIcon aria-hidden="true" />}
          disabledReason={session.walkthrough ? undefined : "Waiting for the walkthrough"}
          onClick={() => {
            onPresent()
            if (mobile) onDismiss()
          }} />
        {copy}
        {close}
      </>} />
      <WalkthroughDetailView session={session} context={context} onOpened={mobile ? onDismiss : undefined} />
    </div>
  )
}

// CopyWalkthroughPrompt copies the prompt that teaches an agent to prepare
// and publish a walkthrough to this zero (decisions 0049, 0202): an icon in
// the view header, or a labeled button in the empty list.
function CopyWalkthroughPrompt({ project, labeled = false, copied, onCopied }: {
  project: string
  labeled?: boolean
  copied?: boolean
  onCopied?(): void
}) {
  // A view only server takes no walkthroughs over HTTP: the CLI only.
  const viewOnly = useViewOnly()
  return <CopyPrompt labeled={labeled} copied={copied} onCopied={onCopied}
    text={(place) => agentInstructions(viewOnly ? null : shareableOrigin(window.location.origin), project, place)}
    purpose={(where) => `teach your agent${where ? ` ${where}` : ""} to publish walkthroughs`} />
}

// WalkthroughsOnboarding is the empty list (decision 0203): what a
// walkthrough is, then the steps to get one. After a copy the steps
// advance and the view says it waits; the list replaces it once a
// walkthrough is published. Leaving the view remounts it, ending the wait.
function WalkthroughsOnboarding({ project, error }: { project: string; error: string }) {
  const [waiting, setWaiting] = useState(false)
  const place = useServerPlace()
  const paste = pasteStep(place)
  return (
    <div className="sidebar-message agent-onboarding">
      {error && <StatusMessage tone="error" role="alert">{error}</StatusMessage>}
      <p className="agent-onboarding-lead">A walkthrough is a guided tour of code, written by your AI agent: steps that open the exact lines they explain.</p>
      <Steps aria-label="Get a walkthrough">
        <Step title="Copy the setup prompt" state={waiting ? "done" : "todo"}>
          {!waiting && <p>It teaches your agent how to write a walkthrough and publish it here.</p>}
          <CopyWalkthroughPrompt project={project} labeled copied={waiting} onCopied={() => setWaiting(true)} />
        </Step>
        <Step title={paste.title} state={waiting ? "now" : "todo"}>
          <p>{paste.detail}</p>
        </Step>
        <Step title="Ask what to explain">
          <p>&ldquo;Walk me through how login sessions refresh.&rdquo; It shows up in this list.</p>
        </Step>
      </Steps>
      {waiting && <p className="agent-waiting" role="status">Waiting for your agent. Its walkthrough shows up here when it&rsquo;s published.</p>}
    </div>
  )
}

interface ListProps {
  session: WalkthroughSession
  project: string
  onOpened: (() => void) | undefined
  shown: boolean
}

// Relative ages advance independently of response identity. Only the visible
// populated list owns this displayed clock; it never updates the workspace.
function useListTime(active: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    let timer = 0
    const update = () => setNow(Date.now())
    const returned = () => {
      window.clearInterval(timer)
      if (document.visibilityState === "visible") {
        update()
        timer = window.setInterval(update, 5_000)
      }
    }
    returned()
    document.addEventListener("visibilitychange", returned)
    window.addEventListener("focus", update)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener("visibilitychange", returned)
      window.removeEventListener("focus", update)
    }
  }, [active])
  return now
}

function WalkthroughList({ session, project, onOpened, shown }: ListProps) {
  const { error, refresh, result } = session.list
  const entries = useMemo(() => result ?? [], [result])
  const now = useListTime(shown && entries.length > 0)
  const open = (index: number) => {
    const entry = entries[index]
    if (!entry) return
    session.open(entry.id)
    onOpened?.()
  }
  const { container, tabIndex, setFocused, onKeyDown } = useRovingRows(entries.length, -1, open)
  if (error && !result) {
    return (
      <div className="sidebar-message">
        <StatusMessage tone="error" role="alert">{error}</StatusMessage>
        <Button variant="outline" onClick={refresh}>Retry</Button>
      </div>
    )
  }
  if (!result) return <div className="sidebar-message"><StatusMessage>Loading walkthroughs…</StatusMessage></div>
  if (entries.length === 0) return <WalkthroughsOnboarding key={shown ? "shown" : "hidden"} project={project} error={error} />

  return (
    <div className="walkthroughs-scroll">
      {error && <StatusMessage tone="error" role="alert" className="walkthroughs-stale">{error}</StatusMessage>}
      <div ref={container} className="walkthrough-rows" role="listbox" aria-label="Walkthroughs" onKeyDown={onKeyDown}>
        {entries.map((entry, index) => {
          const age = commitAge(entry.updatedAt, now)
          const fresh = session.isNewEntry(entry.id, entry.updatedAt)
          const progress = session.progressFor(entry.id, entry.updatedAt)
          const state = progress.finished ? "finished" : progress.visited.length > 0 ? `${progress.visited.length.toLocaleString()} read` : ""
          return (
            <ListRow key={entry.id} role="option" aria-selected={false} tabIndex={index === tabIndex ? 0 : -1}
              className="walkthrough-row" title={`${entry.title}\nUpdated ${commitDate(entry.updatedAt)}`} data-new={fresh || undefined}
              aria-label={`${entry.title}${fresh ? ", new" : ""}, ${plural(entry.stepCount, "step")}${state ? `, ${state}` : ""}, updated ${age.long}`}
              onFocus={() => setFocused(index)} onClick={() => open(index)}>
              <RouteIcon className="walkthrough-row-icon" aria-hidden="true" />
              <span className="walkthrough-row-text">
                <span className="walkthrough-row-title">{entry.title}</span>
                <span className="walkthrough-row-meta">{plural(entry.stepCount, "step")}{state ? ` · ${state}` : ""} · {age.long}</span>
              </span>
              {fresh && <span className="walkthrough-row-new" title="New" aria-hidden="true" />}
            </ListRow>
          )
        })}
      </div>
    </div>
  )
}

interface DetailProps {
  session: WalkthroughSession
  context: CompareContext
  onOpened: (() => void) | undefined
}

function WalkthroughDetailView({ context, session, onOpened }: DetailProps) {
  const { detail } = session
  if (detail.kind === "missing") {
    return (
      <div className="sidebar-message">
        <StatusMessage>This walkthrough was deleted.</StatusMessage>
        <Button variant="outline" onClick={session.close}>All Walkthroughs</Button>
      </div>
    )
  }
  if (detail.kind === "error") {
    return (
      <div className="sidebar-message">
        <StatusMessage tone="error" role="alert">{detail.message}</StatusMessage>
        <Button variant="outline" onClick={session.retry}>Retry</Button>
      </div>
    )
  }
  if (detail.kind !== "ready") return <div className="sidebar-message"><StatusMessage>Loading walkthrough…</StatusMessage></div>
  return <StepList key={detail.walkthrough.id} walkthrough={detail.walkthrough} context={context} session={session} onOpened={onOpened} />
}

interface StepListProps extends DetailProps {
  walkthrough: Walkthrough
}

// Options are the overview (the cover) and then each step.
function positionAt(index: number): StepPosition {
  return index === 0 ? null : index - 1
}

function StepList({ context, onOpened, session, walkthrough }: StepListProps) {
  const viewOnly = useViewOnly()
  const [confirming, setConfirming] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const { position, routed, visited } = session
  const current = position === null ? 0 : position + 1
  const open = (index: number) => {
    session.goTo(positionAt(index), false)
    onOpened?.()
  }
  const { container, tabIndex, setFocused, onKeyDown } = useRovingRows(walkthrough.steps.length + 1, current, open)
  const now = useMemo(() => walkthrough.updatedAt ? Date.now() : 0, [walkthrough.updatedAt])
  const remove = () => {
    setDeleteError("")
    session.list.remove(walkthrough.id).then(session.close, (error: unknown) => {
      setDeleteError(error instanceof Error ? error.message : "Couldn't delete the walkthrough.")
    })
  }
  return (
    <div className="walkthroughs-scroll">
      <div className="walkthrough-heading">
        <h3 className="walkthrough-title">{walkthrough.title}</h3>
        <p className="walkthrough-meta" title={`Updated ${commitDate(walkthrough.updatedAt)}`}>
          {position === null ? plural(walkthrough.steps.length, "step") : `Step ${position + 1} of ${walkthrough.steps.length}`}
          {session.finished ? " · finished" : visited.size > 0 ? ` · ${visited.size.toLocaleString()} read` : ""}
          {" · "}{commitAge(walkthrough.updatedAt, now).long}
        </p>
        {!confirming && !viewOnly && (
          <IconButton className="walkthrough-delete" label="Delete Walkthrough" icon={<Trash2Icon aria-hidden="true" />}
            onClick={() => setConfirming(true)} />
        )}
      </div>
      {confirming && (
        <Notice tone="warning" layout="bar" role="group" aria-label="Delete walkthrough" className="walkthrough-confirm">
          <span>Delete this walkthrough? Zero keeps no copy.</span>
          {deleteError && <span role="alert">{deleteError}</span>}
          <span className="walkthrough-confirm-actions">
            <Button size="sm" variant="destructive" onClick={remove}>Delete</Button>
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
          </span>
        </Notice>
      )}
      <div ref={container} className="walkthrough-rows" role="listbox" aria-label="Steps" onKeyDown={onKeyDown}>
        {[null, ...walkthrough.steps].map((step, index) => {
          const selected = routed && index === current
          const label = step ? stepLabel(step, context) : "Overview"
          const title = step ? step.title : "Overview"
          const read = step !== null && visited.has(index - 1)
          return (
            <ListRow key={index} role="option" aria-selected={selected} selected={selected}
              tabIndex={index === tabIndex ? 0 : -1} className="walkthrough-step"
              data-visited={read || undefined}
              aria-label={step ? `Step ${index} of ${walkthrough.steps.length}: ${title}, ${label}${read ? ", read" : ""}` : "Overview"}
              title={step ? `${title}\n${label}${read ? "\nRead" : ""}` : walkthrough.title}
              onFocus={() => setFocused(index)} onClick={() => open(index)}>
              <span className="walkthrough-step-number" aria-hidden="true">
                {step ? read && !selected ? <CheckIcon className="walkthrough-step-read" /> : index : ""}
              </span>
              <span className="walkthrough-step-icon" aria-hidden="true">{step ? stepIcon(step) : <BookOpenIcon aria-hidden="true" />}</span>
              <span className="walkthrough-row-text">
                <span className="walkthrough-row-title">{title}</span>
                {step && <span className="walkthrough-row-meta">{label}</span>}
              </span>
            </ListRow>
          )
        })}
      </div>
    </div>
  )
}
