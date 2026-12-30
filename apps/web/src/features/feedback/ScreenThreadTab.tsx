import type { FeedbackStatus, FeedbackThread, FeedbackVisual } from "@zero/contracts"
import { AppWindowIcon, ArrowUpRightIcon, CheckIcon, ClipboardCopyIcon, ImageOffIcon, XIcon } from "lucide-react"
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"

import { Button } from "../../components/ui/button.tsx"
import { StatusMessage } from "../../components/ui/notice.tsx"
import { SegmentedControl, SegmentedItem } from "../../components/ui/segmented-control.tsx"
import { shortHash } from "../../lib/commit-hash.ts"
import { commitAge, commitDate } from "../source-control/compare.ts"
import { threadRoute, threadTitle, type ThreadRoute } from "./feedback-model.ts"
import { FeedbackThreadZone } from "./FeedbackThreadZone.tsx"
import type { StageImage } from "./MessageImage.tsx"
import { copyImage, cropPNG } from "./screen-image.ts"
import type { FeedbackActions, FeedbackSession } from "./use-feedback.ts"
import { ExternalPageMark, VisualShot } from "./VisualTarget.tsx"
import { copyMargin, expand } from "./visual-geometry.ts"
import { attachmentURL, elementDetails, elementLabel, isExternalPage, isVisualThread, pageAddress, pageOpener, pageWhere, replyImages, visualPlace } from "./visual-model.ts"

interface ScreenThreadTabProps {
  project: string
  feedbackId: string
  number: number
  // session reads the feedback holding the thread.
  session: FeedbackSession
  navigate(href: string): void
  // reviewPage opens a page in the project's Browser tab, which remembers
  // it (decision 0184); null where the desktop app does not host the Browser.
  reviewPage: ((url: string) => void) | null
  // onPin keeps the preview tab open once the reviewer writes in it.
  onPin(): void
  onClose(): void
  onOpenThread(route: ThreadRoute): void
}

// ScreenThreadTab is a visual thread's own tab (decision 0182): the
// screenshot as it was captured with the region marked, beside the page it
// came from and the conversation. It reads the stored screenshot, so the
// evidence stays as it was however the page changes since.
export function ScreenThreadTab({ feedbackId, navigate, number, onClose, onOpenThread, onPin, project, reviewPage, session }: ScreenThreadTabProps) {
  const { feedback, load } = session
  const thread = feedback?.id === feedbackId ? feedback.threads.find((entry) => entry.number === number) ?? null : null
  if (load.kind === "missing") {
    return <Gone message="This feedback was deleted." onClose={onClose} />
  }
  if (!thread && load.kind === "error") {
    return (
      <div className="error" role="alert">
        <p>{load.message}</p>
        <Button variant="outline" onClick={session.retry}>Try again</Button>
      </div>
    )
  }
  if (!feedback || feedback.id !== feedbackId) return <StatusMessage className="document-loading">Loading the thread…</StatusMessage>
  if (!thread) return <Gone message={`Thread ${number} was deleted.`} onClose={onClose} />
  if (!isVisualThread(thread)) {
    const route = threadRoute(project, thread)
    return (
      <div className="empty">
        <p>Thread {number} is on code, not a screenshot.</p>
        {route && <Button variant="outline" onClick={() => onOpenThread(route)}>Open where it was written</Button>}
      </div>
    )
  }
  return <ScreenThread key={`${feedbackId}:${number}`} project={project} feedbackId={feedbackId} branch={feedback.branch} thread={thread} visual={thread.visual}
    actions={session.actions} navigate={navigate} reviewPage={reviewPage} onPin={onPin} />
}

function Gone({ message, onClose }: { message: string; onClose(): void }) {
  return (
    <div className="empty">
      <p>{message}</p>
      <Button variant="outline" onClick={onClose}>Close tab</Button>
    </div>
  )
}

// Age is a time as long ago as it reads now.
function Age({ time }: { time: string }) {
  const now = useMemo(() => time ? Date.now() : 0, [time])
  return <time dateTime={time} title={commitDate(time)}>{commitAge(time, now).long}</time>
}

type Scale = "fit" | "actual"

// detailLimit is how many values of one element fact show before More.
const detailLimit = 4
const schemeLabels = { light: "Light", dark: "Dark" }

interface ThreadProps {
  project: string
  feedbackId: string
  branch: string
  thread: FeedbackThread
  visual: FeedbackVisual
  actions: FeedbackActions
  navigate(href: string): void
  reviewPage: ((url: string) => void) | null
  onPin(): void
}

function ScreenThread({ actions, branch, feedbackId, navigate, onPin, project, reviewPage, thread, visual }: ThreadProps) {
  const image = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)
  const [scale, setScale] = useState<Scale>("fit")
  // The stage shows the screenshot, or a reply's image (decision 0197).
  const [stage, setStage] = useState<StageImage>("screenshot")
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle")
  const [allDetails, setAllDetails] = useState(false)
  const pin = useRef(onPin)
  useLayoutEffect(() => { pin.current = onPin })
  useEffect(() => {
    if (copy === "idle") return
    const timer = window.setTimeout(() => setCopy("idle"), 1600)
    return () => window.clearTimeout(timer)
  }, [copy])
  // Actual size centers the region, which may sit outside the pane.
  useEffect(() => {
    const area = canvas.current
    if (scale !== "actual" || !area) return
    const mark = area.querySelector(".visual-mark")
    if (mark instanceof HTMLElement) mark.scrollIntoView({ block: "center", inline: "center" })
  }, [scale, stage])
  // Writing in the tab keeps it: replies and status changes pin it.
  const zoneActions = useMemo(() => ({
    reply: (number: number, body: string, status?: FeedbackStatus) => actions.reply(number, body, status).then((updated) => {
      pin.current()
      return updated
    }),
    removeThread: (number: number) => actions.removeThread(number),
  }), [actions])

  const { attachment, element, head, page, rect } = visual
  const src = attachmentURL(project, feedbackId, attachment.id)
  const shown = visual.available && !failed
  // A reply's image shows at the screenshot's scale: the agent captured
  // the same page again.
  const dsf = page?.viewport.deviceScaleFactor ?? 1
  const replies = replyImages(thread)
  const reply = typeof stage === "number" ? replies.find((entry) => entry.message === stage) ?? null : null
  const showImage = (image: StageImage) => {
    setStage(image)
    canvas.current?.focus({ preventScroll: true })
  }
  const place = visualPlace(visual)
  const opener = useMemo(() => page ? pageOpener(page, reviewPage !== null) : null, [page, reviewPage])
  const where = page ? pageWhere(page) : ""
  // An external page names no commit, even one stored before 0200.
  const external = isExternalPage(page)
  const details = useMemo(() => element ? elementDetails(element) : [], [element])
  const hiddenDetails = details.reduce((count, detail) => count + Math.max(0, detail.values.length - detailLimit), 0)

  const copyCrop = () => {
    const shot = image.current
    if (!shot) return
    const area = expand(rect, copyMargin, { width: attachment.width, height: attachment.height })
    copyImage(cropPNG(shot, area)).then(() => setCopy("copied"), () => setCopy("failed"))
  }
  const openPage = () => {
    if (!page) return
    if (opener === "review" && reviewPage) reviewPage(page.url)
    else window.open(page.url, "_blank", "noopener,noreferrer")
  }

  return (
    <div className="screen-tab">
      <div className="screen-tab-layout">
        <section className="screen-tab-stage" aria-label="Screenshot">
          <div className="screen-tab-bar">
            {replies.length > 0 && (
              <SegmentedControl size="sm" aria-label="Image on the stage">
                <SegmentedItem pressed={!reply} onClick={() => setStage("screenshot")}>Screenshot</SegmentedItem>
                {replies.map((entry) => (
                  <SegmentedItem key={entry.message} pressed={reply?.message === entry.message} onClick={() => setStage(entry.message)}>Reply {entry.message}</SegmentedItem>
                ))}
              </SegmentedControl>
            )}
            {(shown || reply) && (
              <SegmentedControl size="sm" aria-label="Zoom">
                <SegmentedItem pressed={scale === "fit"} onClick={() => setScale("fit")}>Fit</SegmentedItem>
                <SegmentedItem pressed={scale === "actual"} onClick={() => setScale("actual")}>Actual size</SegmentedItem>
              </SegmentedControl>
            )}
            <span className="screen-tab-readout">
              {reply
                ? <>Reply {reply.message} image <span className="screen-figure">{reply.attachment.width} × {reply.attachment.height}</span> px</>
                : <>Region <span className="screen-figure">{rect.width} × {rect.height}</span> of <span className="screen-figure">{attachment.width} × {attachment.height}</span> px</>}
            </span>
          </div>
          {reply
            ? <div ref={canvas} className="screen-tab-canvas" data-scale={scale} tabIndex={0}
              aria-label={`Image of reply ${reply.message}, ${reply.attachment.width} by ${reply.attachment.height} pixels`}>
              <div className="screen-tab-frame"
                style={scale === "fit"
                  ? { width: `min(100cqw, calc(100cqh * ${reply.attachment.width} / ${reply.attachment.height}))` }
                  : { width: `${reply.attachment.width / dsf}px`, height: `${reply.attachment.height / dsf}px` }}>
                <span className="visual-shot" style={{ aspectRatio: `${reply.attachment.width} / ${reply.attachment.height}` }}>
                  <img className="visual-image" src={attachmentURL(project, feedbackId, reply.attachment.id)} alt="" draggable={false} />
                </span>
              </div>
            </div>
            : shown
            ? <div ref={canvas} className="screen-tab-canvas" data-scale={scale} tabIndex={0}
              aria-label={`Screenshot of ${place}, ${attachment.width} by ${attachment.height} pixels, region ${rect.width} by ${rect.height} at ${rect.x}, ${rect.y} marked`}>
              <div className="screen-tab-frame"
                style={scale === "fit"
                  ? { width: `min(100cqw, calc(100cqh * ${attachment.width} / ${attachment.height}))` }
                  : { width: `${attachment.width / dsf}px`, height: `${attachment.height / dsf}px` }}>
                <VisualShot src={src} visual={visual} imageRef={image} onFailed={() => setFailed(true)} />
              </div>
            </div>
            : <p className="screen-tab-missing">
              <ImageOffIcon aria-hidden="true" />
              {failed ? "The screenshot couldn't be read." : "The screenshot isn't stored: it was dropped for the storage budget, or its file is missing. The thread stays."}
            </p>}
        </section>
        <aside className="screen-tab-side" aria-label={`Thread ${thread.number}: ${threadTitle(thread)}`}>
          <div className="screen-tab-summary">
            <dl className="screen-tab-facts">
              {page && <>
                <dt>Page</dt>
                <dd>
                  <span className="screen-tab-url" title={page.url}><AppWindowIcon aria-hidden="true" />{pageAddress(page.url)}</span>
                  {where && <span className="screen-muted">{where}</span>}
                  {external && <ExternalPageMark>External page: not served from this project</ExternalPageMark>}
                </dd>
                {page.title && <><dt>Title</dt><dd className="screen-tab-text">{page.title}</dd></>}
                {page.colorScheme && <><dt>Scheme</dt><dd className="screen-tab-text">{schemeLabels[page.colorScheme]}</dd></>}
              </>}
              {element && <>
                <dt>Element</dt>
                <dd>
                  <span className="screen-element">{elementLabel(element)}</span>
                  {element.selector && <span className="screen-muted screen-tab-selector" title={element.selector}>{element.selector}</span>}
                </dd>
                {/* The page's own words: text only, never markup. */}
                {details.map((detail) => (
                  <Fragment key={detail.label}>
                    <dt>{detail.label}</dt>
                    <dd className="screen-tab-fact">
                      {(allDetails ? detail.values : detail.values.slice(0, detailLimit)).map((value, index) => <span key={`${index}:${value}`}>{value}</span>)}
                    </dd>
                  </Fragment>
                ))}
                {hiddenDetails > 0 && <>
                  <dt />
                  <dd>
                    <Button variant="link" size="inline" aria-expanded={allDetails} onClick={() => setAllDetails((all) => !all)}>
                      {allDetails ? "Less" : `${hiddenDetails.toLocaleString()} more`}
                    </Button>
                  </dd>
                </>}
              </>}
              <dt>Captured</dt>
              <dd className="screen-tab-text">
                <Age time={thread.createdAt} />
                {head && !external && <> · code at <code className="screen-tab-hash" title={head}>{shortHash(head)}</code></>}
              </dd>
            </dl>
            {(shown || opener) && (
              <div className="visual-actions">
                {shown && !reply && <>
                  <Button size="sm" variant="outline" data-status={copy} onClick={copyCrop}>
                    {copy === "copied" ? <CheckIcon aria-hidden="true" /> : copy === "failed" ? <XIcon aria-hidden="true" /> : <ClipboardCopyIcon aria-hidden="true" />}
                    {copy === "copied" ? "Copied" : copy === "failed" ? "Copy failed" : "Copy crop"}
                  </Button>
                  <span className="visually-hidden" role="status">{copy === "copied" ? "Crop copied" : copy === "failed" ? "Copy failed" : ""}</span>
                </>}
                {opener && (
                  <Button size="sm" variant="outline" title={opener === "review" ? "Open the page in the Browser tab" : "Open the page in a new tab"} onClick={openPage}>
                    Open page<ArrowUpRightIcon aria-hidden="true" />
                  </Button>
                )}
              </div>
            )}
          </div>
          <FeedbackThreadZone thread={thread} feedbackId={feedbackId} project={project} branch={branch} actions={zoneActions} navigate={navigate} collapsible={false}
            shownImage={reply ? reply.message : "screenshot"} onShowImage={showImage} />
        </aside>
      </div>
    </div>
  )
}
