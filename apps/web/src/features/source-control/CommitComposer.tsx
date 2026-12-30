import { Menu } from "@base-ui/react/menu"
import { CheckIcon, ChevronDownIcon, XIcon } from "lucide-react"
import { useId, useRef } from "react"

import type { CommitAttempt } from "@zero/contracts"
import { Button } from "../../components/ui/button.tsx"
import { CopyButton } from "../../components/ui/copy-button.tsx"
import { DialogShell } from "../../components/ui/dialog-shell.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { menuItemClass, menuPopupClass, menuPositionerClass } from "../../components/ui/menu.ts"
import { Notice, StatusMessage } from "../../components/ui/notice.tsx"
import { TextArea } from "../../components/ui/text-field.tsx"
import { ViewHeader } from "../../components/ui/view-header.tsx"
import { shortHash } from "../../lib/commit-hash.ts"
import { OverlayLayer } from "../../lib/overlay-layers.ts"
import { isSendKey, sendKeys } from "../../lib/send-key.ts"
import { updateCommitDraft, useCommitDraft } from "./commit-draft.ts"
import { blockNotice, canCommit, commitHint, commitLabel, elapsed, outputTail } from "./commit-model.ts"
import type { CommittingState } from "./use-committing.ts"

interface CommitComposerProps {
  project: string
  // branch is empty when HEAD is detached.
  branch: string
  committing: CommittingState
}

// CommitComposer commits what is staged (decision 0209): the last commit and
// its Undo, a failure's output, the message, and the commit button, whose
// menu amends and signs off. A checkout that can't commit says why instead.
export function CommitComposer({ branch, committing, project }: CommitComposerProps) {
  const draft = useCommitDraft(project)
  const { commit, commitError, dismissError, sending, stageAll, stageError, staging, state, undo } = committing
  const field = useRef<HTMLTextAreaElement>(null)
  if (!state) return null

  const running = state.running
  const busy = running || sending
  const head = state.head
  const amend = head !== "" && draft.amend === head
  const ready = !busy && canCommit({ amend, message: draft.message, staged: staging.count })
  const offerStageAll = !busy && !amend && staging.count === 0 && staging.stages.size > 0
  const last = state.last
  const notice = blockNotice(state.blocked)

  const setAmend = (on: boolean) => {
    // The box takes the last message when it is empty, and gives back one
    // it took and nobody edited.
    if (on) updateCommitDraft(project, { amend: head, ...draft.message.trim() ? {} : { message: state.message } })
    else updateCommitDraft(project, { amend: "", ...draft.message === state.message ? { message: "" } : {} })
    field.current?.focus()
  }
  const submit = () => { if (ready) commit() }

  return (
    <section className="commit-composer" aria-label="Commit">
      {last?.outcome === "committed" && last.undoable && (
        <div className="commit-done" role="status">
          <code className="commit-row-hash">{shortHash(last.hash)}</code>
          <span className="commit-done-subject" title={last.subject}>{last.subject}</span>
          <Button variant="link" size="inline" title="Take this commit back; its files stay staged" disabled={busy}
            onClick={() => { undo(last.hash); field.current?.focus() }}>Undo</Button>
        </div>
      )}
      {(stageError || commitError) && (
        <Notice tone="error" className="commit-error">
          <p className="commit-error-text">{commitError || stageError}</p>
          <IconButton size="xs" label="Dismiss" icon={<XIcon aria-hidden="true" />} onClick={dismissError} />
        </Notice>
      )}
      {!busy && !commitError && !notice && last && last.outcome !== "committed" && <FailedCommit key={last.id} attempt={last} />}
      {notice ? (
        <div className="commit-blocked" role="status">
          <StatusMessage tone="info">{notice.text}</StatusMessage>
          {notice.commands.map((command) => (
            <div key={command} className="commit-command">
              <code>{command}</code>
              <CopyButton text={command} label="Copy command" />
            </div>
          ))}
        </div>
      ) : <>
        <TextArea ref={field} className="commit-message" rows={2} aria-label="Commit message" aria-keyshortcuts="Control+Enter Meta+Enter"
          placeholder={branch ? `Message for ${branch}` : "Message for a detached HEAD"} value={draft.message} readOnly={busy}
          onChange={(event) => updateCommitDraft(project, { message: event.target.value })}
          onKeyDown={(event) => {
            if (!isSendKey(event)) return
            event.preventDefault()
            submit()
          }} />
        {amend && state.pushed && <StatusMessage className="commit-note" tone="warning">The last commit is already pushed. Amending it needs a force push.</StatusMessage>}
        <div className="commit-footer">
          {offerStageAll && <Button variant="outline" onClick={() => stageAll(true)}>Stage All</Button>}
          <span className="commit-hint" role={running ? "timer" : undefined}>
            {running ? elapsed(state.seconds) : offerStageAll || sending ? "" : staging.count === 0 && !amend ? "Nothing to commit" : commitHint(draft.message, sendKeys)}
          </span>
          {running && <Button variant="outline" onClick={committing.cancel}>Cancel</Button>}
          <div className="commit-split" role="group" aria-label="Commit">
            <Button disabled={!ready} focusableWhenDisabled title={ready ? `${commitLabel({ amend, busy, staged: staging.count })} (${sendKeys})` : undefined} onClick={submit}>
              {commitLabel({ amend, busy, staged: staging.count })}
            </Button>
            <Menu.Root>
              <Menu.Trigger disabled={busy} render={<Button className="commit-menu" aria-label="Commit options" title="Commit options" />}>
                <ChevronDownIcon aria-hidden="true" />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner className={menuPositionerClass} sideOffset={4} align="end">
                  <Menu.Popup className={menuPopupClass} aria-label="Commit options" finalFocus={field}>
                    <Menu.CheckboxItem className={menuItemClass} checked={amend} disabled={!head} closeOnClick onCheckedChange={setAmend}>
                      <Menu.CheckboxItemIndicator className="diff-option-check" keepMounted><CheckIcon aria-hidden="true" /></Menu.CheckboxItemIndicator>
                      Amend Last Commit
                    </Menu.CheckboxItem>
                    <Menu.CheckboxItem className={menuItemClass} checked={draft.signOff} closeOnClick
                      onCheckedChange={(signOff) => updateCommitDraft(project, { signOff })}>
                      <Menu.CheckboxItemIndicator className="diff-option-check" keepMounted><CheckIcon aria-hidden="true" /></Menu.CheckboxItemIndicator>
                      Add Signed-off-by
                    </Menu.CheckboxItem>
                    <OverlayLayer />
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </div>
        </div>
      </>}
    </section>
  )
}

// tailLines is how much of git's output shows in the pane.
const tailLines = 6

// FailedCommit shows the end of what git and its hooks printed; Full Output
// opens the rest. The message and what is staged stay.
function FailedCommit({ attempt }: { attempt: CommitAttempt }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  if (attempt.outcome === "cancelled") return <StatusMessage className="commit-note" role="status">Commit cancelled. Files stay staged.</StatusMessage>
  const { cut, text } = outputTail(attempt.output, tailLines)
  return <>
    <Notice tone="error" className="commit-failed">
      <div className="commit-failed-header">
        <span>Commit failed</span>
        {(cut || attempt.outputTruncated) && <Button variant="link" size="inline" onClick={() => dialog.current?.showModal()}>Full Output</Button>}
        <CopyButton text={attempt.output} label="Copy output" />
      </div>
      <pre className="commit-output">{text}</pre>
    </Notice>
    <DialogShell ref={dialog} className="commit-output-dialog" aria-labelledby={titleId}
      onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
      <ViewHeader variant="dialog" title="Commit Output" titleId={titleId} actions={<>
        <CopyButton text={attempt.output} label="Copy output" />
        <IconButton label="Close" icon={<XIcon aria-hidden="true" />} onClick={() => dialog.current?.close()} />
      </>} />
      {attempt.outputTruncated && <StatusMessage className="commit-note">Only the end of the output was kept.</StatusMessage>}
      <pre className="commit-output" tabIndex={0}>{attempt.output}</pre>
    </DialogShell>
  </>
}
