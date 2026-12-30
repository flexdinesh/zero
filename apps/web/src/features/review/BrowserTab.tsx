import { AppWindowIcon, ArrowLeftIcon, ArrowRightIcon, CornerDownLeftIcon, EyeIcon, EyeOffIcon, MessageSquarePlusIcon, RotateCwIcon, XIcon } from "lucide-react"
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react"

import { Button } from "../../components/ui/button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { Kbd } from "../../components/ui/kbd.tsx"
import { ListButton, ListRow } from "../../components/ui/list-row.tsx"
import { Notice } from "../../components/ui/notice.tsx"
import { ProgressBar } from "../../components/ui/progress-bar.tsx"
import { TextField } from "../../components/ui/text-field.tsx"
import { ToggleButton } from "../../components/ui/toggle-button.tsx"
import type { BrowserFailure } from "../../lib/desktop-bridge.ts"
import { AgentTeaching } from "../agent-prompt/AgentTeaching.tsx"
import { useOverlayLayer, useOverlayOpen } from "../../lib/overlay-layers.ts"
import { blockingFailure, currentPage, failureText, refusedFailure, stageView } from "./browser-model.ts"
import { pageLabel, reviewChoices, type ReviewChoice } from "./review-model.ts"
import { commentKeys, type BrowserComments } from "./use-browser-comments.ts"
import { useBrowserStage } from "./use-browser-stage.ts"
import type { ProjectBrowser } from "./use-project-browser.ts"

const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
const locationKeys = mac ? "⌘L" : "Ctrl+L"

interface BrowserTabProps {
  browser: ProjectBrowser
  comments: BrowserComments
  project: string
}

// BrowserTab is one of the project's Browser tabs (decisions 0184, 0195): a
// browser's controls above a stage. The desktop app draws the page of the
// developer's app, the guest, over the stage's rectangle; Zero's page is
// under it and draws there only what stands in for the page: the prompt
// before one opens, the offer to load again a page that closed, a failure,
// or the guest's snapshot while an overlay is open.
// Comment puts the page in comment mode, where a click or a drag picks
// what a comment is about; the app shows the composer beside the pick.
export function BrowserTab({ browser, comments, project }: BrowserTabProps) {
  const { state, recent, remembered, forget, open, act, registerField, tab } = browser
  const page = currentPage(state, remembered)
  const view = stageView(state, remembered)
  const failure = blockingFailure(state)
  const { attach, cover } = useBrowserStage(project, tab, view === "page")
  const commenting = comments.available && state?.commenting === true
  const overlay = useOverlayOpen()
  // Escape in Zero's page ends comment mode; in the guest's page, where the
  // keyboard is between picks, the app ends it. A field or an overlay that
  // takes Escape keeps it.
  useEffect(() => {
    if (!commenting || overlay) return
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      act("endComment")
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [act, commenting, overlay])
  const noComment = failure ? "The page did not load" : view !== "page" || !state?.url ? "Open a page first" : undefined

  return (
    <div className="browser-tab">
      <h1 className="visually-hidden">Browser</h1>
      <div className="browser-bar" role="group" aria-label="Browser controls">
        <IconButton label="Back" icon={<ArrowLeftIcon aria-hidden="true" />}
          disabledReason={state?.canGoBack ? undefined : "No earlier page"} onClick={() => act("back")} />
        <IconButton label="Forward" icon={<ArrowRightIcon aria-hidden="true" />}
          disabledReason={state?.canGoForward ? undefined : "No later page"} onClick={() => act("forward")} />
        {state?.loading ? (
          <IconButton label="Stop loading" icon={<XIcon aria-hidden="true" />} onClick={() => act("stop")} />
        ) : (
          <IconButton label="Reload" icon={<RotateCwIcon aria-hidden="true" />}
            disabledReason={state ? undefined : "No page open"} onClick={() => act("reload")} />
        )}
        <AddressField page={page} recent={recent} onOpen={open} onForget={forget} registerField={registerField} />
        {comments.available && <>
          {commenting && <span className="browser-comment-hint" role="status">Click an element or drag a region · Esc to finish</span>}
          <ToggleButton size="text" className="browser-comment-toggle" pressed={commenting} disabledReason={noComment}
            title={commenting ? `Stop commenting (${commentKeys})` : `Comment on the page (${commentKeys})`}
            onPressedChange={(on) => act(on ? "comment" : "endComment")}>
            <MessageSquarePlusIcon aria-hidden="true" />Comment
          </ToggleButton>
          <IconButton label="Show comment pins" title={comments.pins ? "Hide comment pins" : "Show comment pins"} aria-pressed={comments.pins}
            icon={comments.pins ? <EyeIcon aria-hidden="true" /> : <EyeOffIcon aria-hidden="true" />} onClick={() => comments.setPins(!comments.pins)} />
        </>}
      </div>
      <ProgressBar active={Boolean(state?.loading)} label="Loading page" />
      <RefusedNotice failure={refusedFailure(state)} />
      <div ref={attach} className="browser-stage" data-view={view}>
        {cover && <img className="browser-stage-cover" src={cover} alt="" draggable={false} />}
        {view === "empty" && <EmptyStage recent={recent} teach={comments.available} onOpen={open} onForget={forget} />}
        {view === "closed" && <ClosedStage url={remembered} onReload={() => open(remembered)} />}
        {failure && <FailedStage failure={failure} onRetry={() => {
          if (failure.kind === "crashed") act("reload")
          else open(failure.url || page)
        }} />}
      </div>
    </div>
  )
}

interface AddressFieldProps {
  // page is the address the tab stands for, shown while the field is not
  // being edited.
  page: string
  recent: readonly string[]
  onOpen(url: string): void
  // onForget removes a remembered page (decision 0195).
  onForget(url: string): void
  registerField(focus: (() => void) | null): void
}

// AddressField is the address of the guest's page over the project's recent
// pages: typing lists the typed page and the recent ones that match, arrows
// choose, Enter opens, Shift+Delete or a row's remove button forgets a
// remembered page, and Escape or leaving the field puts back the address
// the guest shows. Its list drops over the stage, so it counts as
// an overlay while open.
function AddressField({ page, recent, onOpen, onForget, registerField }: AddressFieldProps) {
  const input = useRef<HTMLInputElement>(null)
  // selecting says the field just took the keyboard and selected its text.
  const selecting = useRef(false)
  // draft is what the reviewer typed; null while the field shows the page.
  const [draft, setDraft] = useState<string | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const listID = useId()
  const query = draft ?? ""
  const choices = draft === null ? [] : reviewChoices(recent, query)
  const active = choices[Math.min(activeIndex, choices.length - 1)]
  const invalid = draft !== null && query.trim() !== "" && choices.length === 0
  const listed = draft !== null && (choices.length > 0 || invalid)
  useOverlayLayer(listed)

  useEffect(() => {
    registerField(() => {
      input.current?.focus()
      input.current?.select()
    })
    return () => registerField(null)
  }, [registerField])

  function restore() {
    setDraft(null)
    setActiveIndex(0)
  }

  function go(choice: ReviewChoice | undefined) {
    if (!choice) return
    restore()
    onOpen(choice.url)
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    selecting.current = false
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (draft === null) {
        setDraft("")
        return
      }
      if (!choices.length) return
      const current = active ? choices.indexOf(active) : -1
      const step = event.key === "ArrowDown" ? 1 : -1
      setActiveIndex((current + step + choices.length) % choices.length)
    } else if (event.key === "Enter") {
      event.preventDefault()
      // An untouched field opens what it shows again.
      go(draft === null ? (page ? { url: page, typed: true } : undefined) : active)
    } else if (event.key === "Delete" && event.shiftKey && active && !active.typed) {
      event.preventDefault()
      onForget(active.url)
    } else if (event.key === "Escape" && draft !== null) {
      event.preventDefault()
      restore()
      input.current?.select()
    }
  }

  const optionID = (index: number) => `${listID}-${index}`
  return (
    <div className="browser-address">
      <TextField
        className="browser-address-field"
        inputRef={input}
        type="url"
        inputMode="url"
        autoComplete="off"
        spellCheck={false}
        placeholder="Address, like localhost:5173"
        aria-label="Page address"
        title={`Page address (${locationKeys})`}
        role="combobox"
        aria-controls={listID}
        aria-expanded={listed && choices.length > 0}
        aria-autocomplete="list"
        aria-activedescendant={active ? optionID(choices.indexOf(active)) : undefined}
        aria-describedby={invalid ? `${listID}-hint` : undefined}
        invalid={invalid}
        value={draft ?? page}
        onFocus={(event) => {
          event.currentTarget.select()
          selecting.current = true
        }}
        // The click that gave the field the keyboard keeps the whole
        // address selected: its mouseup would put a caret in it instead.
        onMouseUp={(event) => {
          if (selecting.current) event.preventDefault()
          selecting.current = false
        }}
        onBlur={() => {
          selecting.current = false
          restore()
        }}
        onChange={(event) => {
          setDraft(event.target.value)
          setActiveIndex(0)
        }}
        onKeyDown={onKeyDown}
        trailing={<Kbd>{draft !== null ? "Enter" : locationKeys}</Kbd>}
      />
      {listed && (
        <div className="ui-popover browser-address-list">
          {invalid ? (
            <p id={`${listID}-hint`} className="browser-address-hint">Enter an http or https address, like localhost:5173.</p>
          ) : (
            <div id={listID} role="listbox" aria-label="Pages">
              {choices.map((choice, index) => (
                <ListRow
                  key={`${choice.typed ? "typed" : "recent"}:${choice.url}`}
                  id={optionID(index)}
                  density="pick"
                  active={choice === active}
                  className="browser-page"
                  role="option"
                  aria-selected={choice === active}
                  aria-label={choice.typed ? `Open ${choice.url}` : `Open ${choice.url}, recent`}
                  title={choice.url}
                  // The field keeps the keyboard, so the list stays open for the click.
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => go(choice)}
                  onMouseMove={choice === active ? undefined : () => setActiveIndex(index)}
                >
                  <AppWindowIcon className="browser-page-icon" aria-hidden="true" />
                  <span className="browser-page-address">{pageLabel(choice.url)}</span>
                  {choice.typed && <span className="browser-page-note">Open</span>}
                  {choice === active && <CornerDownLeftIcon className="browser-page-enter" aria-hidden="true" />}
                  {!choice.typed && (
                    <IconButton size="xs" className="browser-page-forget" tabIndex={-1} label={`Remove ${pageLabel(choice.url)}`}
                      title="Remove from Pages (Shift+Delete)" icon={<XIcon aria-hidden="true" />}
                      onClick={(event) => {
                        event.stopPropagation()
                        onForget(choice.url)
                      }} />
                  )}
                </ListRow>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function failureKey(failure: BrowserFailure): string {
  return `${failure.kind}\n${failure.url}\n${failure.description}`
}

// RefusedNotice says the guest refused a navigation and kept its page: a
// bar above the stage, which leaves the page showing.
function RefusedNotice({ failure }: { failure: BrowserFailure | null }) {
  const [dismissed, setDismissed] = useState("")
  if (!failure || dismissed === failureKey(failure)) return null
  const text = failureText(failure)
  return (
    <Notice tone="warning" layout="bar" className="browser-notice">
      <span className="browser-notice-text"><strong>{text.title}.</strong> {text.detail}</span>
      <IconButton size="xs" label="Dismiss" icon={<XIcon aria-hidden="true" />} onClick={() => setDismissed(failureKey(failure))} />
    </Notice>
  )
}

// EmptyStage fills the stage before the project has a page open. Before
// any page at all, where the Browser takes comments, it shows what
// commenting on a page gives the agent (decision 0203).
function EmptyStage({ recent, teach, onOpen, onForget }: {
  recent: readonly string[]
  teach: boolean
  onOpen(url: string): void
  onForget(url: string): void
}) {
  const titleID = useId()
  return (
    <div className="browser-state">
      <h2 className="browser-state-title">Open a page of your app</h2>
      <p className="browser-state-detail">Enter its address above, like localhost:5173. The page shows here, beside your files.</p>
      {teach && recent.length === 0 && <>
        <p className="browser-state-detail">Then comment on the page itself: your agent gets a screenshot, the element you picked, and where it is in the code, and replies in Feedback.</p>
        <AgentTeaching kind="browser" />
      </>}
      {recent.length > 0 && (
        <div className="browser-state-pages">
          <h3 id={titleID} className="browser-state-label">Recent pages</h3>
          <ul aria-labelledby={titleID}>
            {recent.map((url) => (
              <li key={url} className="browser-page-row">
                <ListButton className="browser-page" title={url} onClick={() => onOpen(url)}>
                  <AppWindowIcon className="browser-page-icon" aria-hidden="true" />
                  <span className="browser-page-address">{pageLabel(url)}</span>
                </ListButton>
                <IconButton size="xs" className="browser-page-remove" label={`Remove ${pageLabel(url)}`}
                  title="Remove from Pages" icon={<XIcon aria-hidden="true" />} onClick={() => onForget(url)} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// ClosedStage fills the stage of a tab whose page closed (decision 0195):
// past the window's page limit, or with the app. It loads only when asked.
function ClosedStage({ url, onReload }: { url: string; onReload(): void }) {
  return (
    <div className="browser-state">
      <h2 className="browser-state-title">{pageLabel(url)} is not loaded</h2>
      <p className="browser-state-detail">
        Zero keeps up to 8 pages loaded in a window and closes the one you looked at longest ago. Pages also close when Zero quits.
      </p>
      <Button variant="outline" size="sm" onClick={onReload}>Reload page</Button>
    </div>
  )
}

// FailedStage fills the stage when the guest has no page to show.
function FailedStage({ failure, onRetry }: { failure: BrowserFailure; onRetry(): void }) {
  const text = failureText(failure)
  return (
    <div className="browser-state" role="alert">
      <h2 className="browser-state-title">{text.title}</h2>
      <p className="browser-state-detail">{text.detail}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>{text.retry}</Button>
    </div>
  )
}
