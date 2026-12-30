import { Menu } from "@base-ui/react/menu"
import { CheckIcon, ChevronDownIcon, EllipsisIcon, GitBranchIcon, ImageIcon, XIcon } from "lucide-react"
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react"

import { FileIcon } from "../../components/FileIcon.tsx"
import { Button } from "../../components/ui/button.tsx"
import { CopyButton } from "../../components/ui/copy-button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { ListRow } from "../../components/ui/list-row.tsx"
import { menuItemClass, menuPopupClass, menuPositionerClass, menuSeparatorClass } from "../../components/ui/menu.ts"
import { Kbd } from "../../components/ui/kbd.tsx"
import { Notice, StatusMessage } from "../../components/ui/notice.tsx"
import { SegmentedControl, SegmentedItem } from "../../components/ui/segmented-control.tsx"
import { Step, Steps } from "../../components/ui/steps.tsx"
import { ViewHeader } from "../../components/ui/view-header.tsx"
import type { Feedback, FeedbackThread } from "@zero/contracts"
import { useClipboardCopy } from "../../lib/clipboard.ts"
import { shareableOrigin } from "../../lib/shareable-origin.ts"
import { agentWhere } from "../../lib/agent-place.ts"
import { agentExamples, pasteStep } from "../agent-prompt/agent-prompt.ts"
import { CopyPrompt } from "../agent-prompt/CopyPrompt.tsx"
import { useServerPlace } from "../projects/ServerPlaceProvider.tsx"
import { useViewOnly } from "../projects/ViewOnlyProvider.tsx"
import { useRovingRows } from "../../lib/use-roving-rows.ts"
import { SidebarBody } from "../../workspace/SidebarBody.tsx"
import { commitAge, commitDate } from "../source-control/compare.ts"
import {
  activity, agentReplies, branchLabel, feedbackMarkdown, feedbackMeta, feedbackPrompt, filterChoices, groupByFile, isUnseen, matchesFilter,
  placeLabel, repliedSince, screenRoute, statusLabels, statusWords, threadRoute, threadTitle, type ThreadRoute,
} from "./feedback-model.ts"
import { FeedbackStatusIcon, FeedbackThreadZone } from "./FeedbackThreadZone.tsx"
import { ExternalPageMark, VisualThumb } from "./VisualTarget.tsx"
import { isExternalPage, isVisualThread } from "./visual-model.ts"
import type { FeedbackActions } from "./use-feedback.ts"
import type { FeedbackViewState } from "./use-feedback-view.ts"
import { OverlayLayer } from "../../lib/overlay-layers.ts"

interface FeedbackViewProps {
  // project is the absolute path the copied prompt names.
  project: string
  // branch is the checkout's branch, "" when detached.
  branch: string
  view: FeedbackViewState
  mobile: boolean
  visible: boolean
  onDismiss(): void
  onOpenThread(route: ThreadRoute): void
  navigate(href: string): void
}

// FeedbackOnboarding is the empty view (decision 0203): what feedback is,
// then the steps in the order the user takes them, naming where the agent
// runs when the project is not local (decisions 0187, 0202). No button:
// the header's Copy Prompt waits for a first thread.
function FeedbackOnboarding({ branch }: { branch: string }) {
  const paste = pasteStep(useServerPlace())
  return (
    <div className="sidebar-message agent-onboarding">
      <p className="agent-onboarding-lead">Review your agent&rsquo;s work like a pull request: comment on lines, and your agent replies in the thread and fixes the code.</p>
      <Steps aria-label={branch ? "Start feedback on this branch" : "Start feedback on this detached HEAD"}>
        <Step title="Comment on code"><p>Select lines in a diff or file, then press <Kbd>C</Kbd>.</p></Step>
        <Step title="Copy the prompt"><p>Copy Prompt in this view&rsquo;s header turns on after your first comment.</p></Step>
        <Step title={paste.title}><p>{paste.detail} Its replies show in each thread.</p></Step>
      </Steps>
    </div>
  )
}

// CopyFeedbackPrompt copies the prompt that sends an agent to the threads
// waiting on it, from the view header; it waits for a first thread.
function CopyFeedbackPrompt({ feedback, project, onCopied }: { feedback: Feedback | null; project: string; onCopied(): void }) {
  const id = feedback && feedback.threads.length > 0 ? feedback.id : ""
  const viewOnly = useViewOnly()
  return <CopyPrompt disabledReason={feedback && id ? undefined : viewOnly ? "No threads yet" : "Comment on code first"} onCopied={onCopied}
    text={(place) => feedback && id ? feedbackPrompt({ origin: shareableOrigin(window.location.origin), project, id, branch: feedback.branch, place }) : ""}
    purpose={(where) => `send your agent${where ? ` ${where}` : ""} to these threads`} />
}

// PromptCopiedNotice says where a copied prompt goes and waits for the
// agent's first reply, which ends it, as does dismissing it (decision 0203).
function PromptCopiedNotice({ onDismiss }: { onDismiss(): void }) {
  const where = agentWhere(useServerPlace())
  return (
    // The copy control announces the copy; the bar stays as a group.
    <Notice tone="success" layout="bar" role="group" aria-label="Prompt copied" className="agent-copied">
      <CheckIcon aria-hidden="true" />
      <span className="agent-copied-text">
        <strong>Prompt copied to clipboard.</strong> Paste it into {where ? `your agent ${where}` : `your coding agent (${agentExamples})`}. Its replies show in each thread.
      </span>
      <IconButton size="xs" label="Dismiss" icon={<XIcon aria-hidden="true" />} onClick={onDismiss} />
    </Notice>
  )
}

// BranchPicker chooses whose feedback the view shows: the checkout's branch
// by default, or any branch with feedback in the repository.
function BranchPicker({ branch: checkout, view }: { branch: string; view: FeedbackViewState }) {
  // The checkout's feedback names its branch once read.
  const branch = view.selectedId === "" && view.session.feedback ? view.session.feedback.branch : checkout
  const entries = view.list.result ?? []
  const current = entries.find((entry) => entry.branch === branch)
  const others = entries.filter((entry) => entry !== current)
  const value = view.selectedId === "" || view.selectedId === current?.id ? "" : view.selectedId
  const shown = value === "" ? branch : view.session.feedback?.branch ?? others.find((entry) => entry.id === value)?.branch ?? ""
  return (
    <Menu.Root>
      <Menu.Trigger render={<Button variant="ghost" size="sm" className="feedback-branch" aria-label={`Branch: ${branchLabel(shown)}`} />}>
        <GitBranchIcon aria-hidden="true" />
        <span className="feedback-branch-name" data-detached={shown ? undefined : true}>{branchLabel(shown)}</span>
        <ChevronDownIcon aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className={menuPositionerClass} sideOffset={4} align="start">
          <Menu.Popup className={menuPopupClass} aria-label="Feedback branches">
            <Menu.RadioGroup value={value} onValueChange={(next: unknown) => {
              if (typeof next === "string") view.show(next)
            }}>
              {[{ id: "", branch, current: true }, ...others.map((entry) => ({ id: entry.id, branch: entry.branch, current: false }))].map((choice) => {
                const summary = choice.current ? current : entries.find((entry) => entry.id === choice.id)
                return (
                  <Menu.RadioItem key={choice.id || "current"} className={menuItemClass} value={choice.id}>
                    <Menu.RadioItemIndicator className="feedback-branch-check" keepMounted>
                      <CheckIcon aria-hidden="true" />
                    </Menu.RadioItemIndicator>
                    <span className="feedback-branch-name" data-detached={choice.branch ? undefined : true}>{branchLabel(choice.branch)}</span>
                    {summary && <span className="feedback-branch-detail">{summary.open.toLocaleString()} open</span>}
                  </Menu.RadioItem>
                )
              })}
            </Menu.RadioGroup>
            <OverlayLayer />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export function FeedbackSidebarView(props: FeedbackViewProps) {
  const { actions } = props.view.session
  // A completion belongs to the session that started it, even if the body
  // is hidden and is still displaying that session's previous snapshot.
  const current = useRef<FeedbackActions | null>(null)
  useLayoutEffect(() => {
    current.current = actions
    return () => { current.current = null }
  }, [actions])
  const isCurrent = useCallback((request: FeedbackActions) => current.current === request, [])
  return <SidebarBody visible={props.visible}><FeedbackView {...props} isCurrent={isCurrent} /></SidebarBody>
}

// A thread opens where it was written. An outdated thread opens in place
// with the text it was about (decision 0120).
export function FeedbackView({ branch, mobile, navigate, onDismiss, onOpenThread, project, view, visible, isCurrent }: FeedbackViewProps & {
  isCurrent(actions: FeedbackActions): boolean
}) {
  const { actions, feedback } = view.session
  const [confirmation, setConfirmation] = useState<{ actions: FeedbackActions; busy: boolean; error: string } | null>(null)
  const markdown = useClipboardCopy()
  const place = useServerPlace()
  const viewOnly = useViewOnly()
  const shownThreads = useMemo(() => (feedback?.threads ?? [])
    .filter((thread) => matchesFilter(thread, view.filter) && (!view.path || thread.location?.path === view.path)), [feedback, view.filter, view.path])
  const remove = () => {
    if (!confirmation || confirmation.actions !== actions || confirmation.busy || !feedback?.id) return
    setConfirmation({ actions, busy: true, error: "" })
    actions.removeFeedback().then(() => {
      if (!isCurrent(actions)) return
      setConfirmation(null)
      view.show("")
    }, (error: unknown) => {
      if (isCurrent(actions)) setConfirmation({ actions, busy: false, error: error instanceof Error ? error.message : "Couldn't delete the feedback." })
    })
  }
  const hasThreads = (feedback?.threads.length ?? 0) > 0
  // A copy waits on the feedback it was made for, counting its agent
  // messages then; a reply, or another branch's feedback, ends the wait.
  const [copiedFor, setCopiedFor] = useState<{ id: string; replies: number } | null>(null)
  const copiedShown = copiedFor !== null && feedback !== null && feedback.id === copiedFor.id && !repliedSince(copiedFor.replies, feedback)
  return (
    <div className="feedback-view">
      <ViewHeader className="explorer-header sidebar-header" title="Feedback" actions={<>
        <CopyFeedbackPrompt feedback={feedback} project={project} onCopied={() => {
          if (feedback?.id) setCopiedFor({ id: feedback.id, replies: agentReplies(feedback) })
        }} />
        <Menu.Root>
          <Menu.Trigger render={<IconButton label="More Feedback Actions" tone={markdown.status === "copied" ? "success" : "default"}
            icon={markdown.status === "copied" ? <CheckIcon aria-hidden="true" /> : <EllipsisIcon aria-hidden="true" />} />} />
          <Menu.Portal>
            <Menu.Positioner className={menuPositionerClass} sideOffset={4} align="end">
              <Menu.Popup className={menuPopupClass} aria-label="Feedback actions">
                <Menu.Item className={menuItemClass} disabled={!feedback || shownThreads.length === 0}
                  onClick={() => { if (feedback) void markdown.copy(feedbackMarkdown(feedback, shownThreads, place)) }}>
                  Copy as Markdown
                </Menu.Item>
                {!viewOnly && <>
                  <Menu.Separator className={menuSeparatorClass} />
                  <Menu.Item className={menuItemClass} disabled={!feedback?.id || confirmation?.actions === actions}
                    onClick={() => setConfirmation({ actions, busy: false, error: "" })}>Delete feedback</Menu.Item>
                </>}
                <OverlayLayer />
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <span className="visually-hidden" role="status">{markdown.status === "copied" ? "Threads copied as Markdown" : markdown.status === "failed" ? "Copy failed" : ""}</span>
        {mobile && <IconButton label="Close feedback" icon={<XIcon aria-hidden="true" />} onClick={onDismiss} />}
      </>} />
      {copiedShown && <PromptCopiedNotice onDismiss={() => setCopiedFor(null)} />}
      <div className="feedback-scroll">
        <div className="feedback-heading">
          <BranchPicker branch={branch} view={view} />
          {feedback?.id && (
            <p className="feedback-meta">
              <code className="feedback-id">{feedback.id}</code>
              <CopyButton text={feedback.id} label={`Copy feedback id ${feedback.id}`} className="feedback-id-copy" />
              <span className="feedback-meta-counts">{feedbackMeta(feedback, view.unseen)}</span>
            </p>
          )}
        </div>
        {confirmation?.actions === actions && feedback?.id && (
          <Notice tone="warning" layout="bar" role="group" aria-label="Delete feedback" className="feedback-confirm">
            <span>Delete every thread on {branchLabel(feedback.branch)}? Zero keeps no copy.</span>
            {confirmation.error && <span role="alert">{confirmation.error}</span>}
            <span className="feedback-confirm-actions">
              <Button size="sm" variant="destructive" disabled={confirmation.busy} onClick={remove}>Delete</Button>
              <Button size="sm" variant="outline" disabled={confirmation.busy} onClick={() => setConfirmation(null)}>Cancel</Button>
            </span>
          </Notice>
        )}
        {hasThreads && (
          <SegmentedControl size="sm" className="feedback-filter" aria-label="Show threads">
            {filterChoices.map((choice) => (
              <SegmentedItem key={choice.value} pressed={view.filter === choice.value} onClick={() => view.setFilter(choice.value)}>{choice.label}</SegmentedItem>
            ))}
          </SegmentedControl>
        )}
        {view.path && (
          <p className="feedback-narrowed">
            <span className="feedback-narrowed-label">Only <code>{view.path}</code></span>
            <IconButton size="xs" label="Show Every File" icon={<XIcon aria-hidden="true" />} onClick={view.clearPath} />
          </p>
        )}
        <FeedbackBody view={view} threads={shownThreads} navigate={navigate} visible={visible} onOpenThread={(route) => {
          onOpenThread(route)
          if (mobile) onDismiss()
        }} />
      </div>
    </div>
  )
}

interface BodyProps {
  view: FeedbackViewState
  visible: boolean
  threads: readonly FeedbackThread[]
  navigate(href: string): void
  onOpenThread(route: ThreadRoute): void
}

function FeedbackBody({ navigate, onOpenThread, threads, view, visible }: BodyProps) {
  const viewOnly = useViewOnly()
  const { load, feedback } = view.session
  if (load.kind === "missing") {
    return (
      <div className="sidebar-message">
        <StatusMessage>This feedback was deleted.</StatusMessage>
        <Button variant="outline" onClick={() => view.show("")}>Show this branch's feedback</Button>
      </div>
    )
  }
  if (load.kind === "error" && !feedback) {
    return (
      <div className="sidebar-message">
        <StatusMessage tone="error" role="alert">{load.message}</StatusMessage>
        <Button variant="outline" onClick={view.session.retry}>Retry</Button>
      </div>
    )
  }
  if (!feedback) return <div className="sidebar-message"><StatusMessage>Loading feedback…</StatusMessage></div>
  if (feedback.threads.length === 0) {
    return viewOnly
      ? <div className="sidebar-message"><StatusMessage>No threads. This server is view only, so you can’t comment.</StatusMessage></div>
      : <FeedbackOnboarding branch={feedback.branch} />
  }
  return <>
    {load.kind === "error" && <StatusMessage tone="error" role="alert" className="feedback-stale">{load.message}</StatusMessage>}
    {threads.length === 0
      ? <div className="sidebar-message"><StatusMessage>{view.filter === "resolved" ? "No resolved threads." : view.filter === "awaiting" ? "Nothing awaits the agent." : "No open threads."}</StatusMessage></div>
      : <ThreadRows key={feedback.id} feedback={feedback} threads={threads} view={view} visible={visible} navigate={navigate} onOpenThread={onOpenThread} />}
  </>
}

interface RowsProps {
  feedback: Feedback
  threads: readonly FeedbackThread[]
  view: FeedbackViewState
  visible: boolean
  navigate(href: string): void
  onOpenThread(route: ThreadRoute): void
}

function ThreadRows({ feedback, navigate, onOpenThread, threads, view, visible }: RowsProps) {
  const groups = useMemo(() => groupByFile(threads), [threads])
  const ordered = useMemo(() => groups.flatMap((group) => group.threads), [groups])
  const [expanded, setExpanded] = useState<number | null>(null)
  const now = useMemo(() => feedback.updatedAt ? Date.now() : 0, [feedback.updatedAt])
  const open = (index: number) => {
    const thread = ordered[index]
    if (!thread) return
    // A visual thread opens its screen tab (decision 0182).
    const route = isVisualThread(thread) ? screenRoute(feedback.project, feedback.id, thread.number) : threadRoute(feedback.project, thread)
    if (route) onOpenThread(route)
    else setExpanded((current) => current === thread.number ? null : thread.number)
  }
  const { container, tabIndex, setFocused, onKeyDown } = useRovingRows(ordered.length, -1, open)
  return (
    <div ref={container} className="feedback-rows" role="listbox" aria-label="Threads"
      onKeyDown={(event) => {
        // Keys inside an expanded thread belong to its controls.
        if (event.target instanceof Element && event.target.closest(".feedback-thread")) return
        onKeyDown(event)
      }}>
      {groups.map((group) => (
        <div key={group.kind === "file" ? group.path : "screens"} role="group" aria-label={group.kind === "file" ? group.path : "Screenshots"} className="feedback-group">
          <div className="feedback-group-header" aria-hidden="true">
            {group.kind === "file"
              ? <><FileIcon path={group.path} /><span className="feedback-group-path" title={group.path}>{group.path}</span></>
              : <><ImageIcon className="feedback-group-icon" /><span className="feedback-group-name">Screenshots</span></>}
          </div>
          {group.threads.map((thread) => {
            const index = ordered.indexOf(thread)
            const visual = isVisualThread(thread) ? thread.visual : null
            const outdated = thread.location?.state === "outdated"
            // Outdated threads open in place.
            const inline = outdated
            const fresh = isUnseen(view.seen, feedback.id, thread)
            const last = thread.messages.at(-1)
            const age = last ? commitAge(last.createdAt, now).long : ""
            const title = threadTitle(thread)
            const external = visual !== null && isExternalPage(visual.page)
            // An external page's mark goes before its address, which may
            // truncate (decision 0200).
            const lead = visual ? `#${thread.number} · ${statusWords[thread.status]} · ` : ""
            const rest = `${placeLabel(thread)} · ${activity(thread)} ${age}`
            const detail = `${lead}${external ? "external page · " : ""}${rest}`
            return [
              <ListRow indent="nested" key={thread.number} role="option" aria-selected={false} tabIndex={index === tabIndex ? 0 : -1}
                className="feedback-row" data-visual={visual ? true : undefined} data-new={fresh || undefined} aria-expanded={inline ? expanded === thread.number : undefined}
                title={`Thread ${thread.number}: ${title}\n${detail}${last ? `\n${commitDate(last.createdAt)}` : ""}`}
                aria-label={`Thread ${thread.number}, ${statusLabels[thread.status]}${fresh ? ", new reply" : ""}: ${title}, ${detail}${outdated ? ", outdated" : ""}`}
                onFocus={() => setFocused(index)} onClick={() => open(index)}>
                {visual
                  ? <VisualThumb project={feedback.project} feedbackId={feedback.id} visual={visual} />
                  : <FeedbackStatusIcon status={thread.status} className="feedback-row-icon feedback-status-icon" />}
                <span className="feedback-row-text">
                  <span className="feedback-row-title">{title}</span>
                  <span className="feedback-row-meta">
                    {external ? <>{lead}<ExternalPageMark /> · {rest}</> : detail}
                    {outdated && <span className="feedback-row-outdated"> · outdated</span>}
                  </span>
                </span>
                {fresh && <span className="feedback-row-new" title="New reply" aria-hidden="true" />}
              </ListRow>,
              inline && expanded === thread.number && (
                <div key={`${thread.number}-thread`} className="feedback-inline">
                  <FeedbackThreadZone thread={thread} feedbackId={feedback.id} project={feedback.project} branch={feedback.branch} actions={view.session.actions} navigate={navigate} visible={visible}
                    before={thread.anchor?.text && thread.anchor.text.length > 0
                      ? <pre className="feedback-original" aria-label="The code this thread was about">{thread.anchor.text.join("\n")}</pre>
                      : undefined} />
                </div>
              ),
            ]
          })}
        </div>
      ))}
    </div>
  )
}
