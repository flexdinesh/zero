import type { FeedbackImage, FeedbackVisual } from "@zero/contracts"
import { ImageOffIcon } from "lucide-react"
import { useState, type CSSProperties, type ReactNode } from "react"

import { Button } from "../../components/ui/button.tsx"
import { copyMargin, cropView, expand } from "./visual-geometry.ts"
import { attachmentURL } from "./visual-model.ts"

// A message's image (decision 0197): in a screenshot thread, a Before and
// After pair, the thread's region beside the image, at one height; in a
// code thread, the image alone. A screen tab can put either on its stage.

// StageImage is what a screen tab's stage shows: the thread's screenshot,
// or the image of the message with that number.
export type StageImage = "screenshot" | number

interface MessageImageProps {
  project: string
  feedbackId: string
  message: number
  image: FeedbackImage
  // visual is the thread's target; null for a code thread.
  visual: FeedbackVisual | null
  // shown and onShow connect the pair to a screen tab's stage.
  shown?: StageImage
  onShow?(image: StageImage): void
}

const missingWords = "The image isn't stored: it was dropped for the storage budget, or its file is missing."

export function MessageImage({ feedbackId, image, message, onShow, project, shown, visual }: MessageImageProps) {
  const [failed, setFailed] = useState(false)
  if (!image.available || failed) {
    return (
      <p className="feedback-image-missing">
        <ImageOffIcon aria-hidden="true" />
        {failed ? "The image couldn't be read." : missingWords}
      </p>
    )
  }
  const { attachment } = image
  const after = <img className="feedback-image-picture" src={attachmentURL(project, feedbackId, attachment.id)} alt="" draggable={false} onError={() => setFailed(true)} />
  if (!visual) {
    const aspect = attachment.width / attachment.height
    return (
      <figure className="feedback-image" aria-label={`Image, ${attachment.width} by ${attachment.height} pixels`}>
        <span className="feedback-image-frame" data-single style={{ aspectRatio: `${attachment.width} / ${attachment.height}`, width: `min(100%, ${attachment.width}px, calc(var(--space-7) * 6 * ${aspect}))` }}>
          {after}
        </span>
      </figure>
    )
  }
  return (
    <figure className="feedback-image" data-pair aria-label="Before and after">
      <Before project={project} feedbackId={feedbackId} visual={visual} pressed={shown === "screenshot"} onShow={onShow} />
      <Cell aspect={attachment.width / attachment.height} label="After" description={`the image of message ${message}, ${attachment.width} by ${attachment.height} pixels`}
        pressed={shown === message} onShow={onShow ? () => onShow(message) : undefined}>
        {after}
      </Cell>
    </figure>
  )
}

interface BeforeProps {
  project: string
  feedbackId: string
  visual: FeedbackVisual
  pressed: boolean
  onShow?(image: StageImage): void
}

// Before is the thread's region plus Copy crop's margin, cut from the
// stored screenshot, or a placeholder of its shape once that is gone.
function Before({ feedbackId, onShow, pressed, project, visual }: BeforeProps) {
  const [failed, setFailed] = useState(false)
  const size = { width: visual.attachment.width, height: visual.attachment.height }
  const area = expand(visual.rect, copyMargin, size)
  const view = cropView(area, size)
  const stored = visual.available && !failed
  return (
    <Cell aspect={view.aspect} label={stored ? "Before" : "Before · not stored"} description="the thread's region of its screenshot"
      pressed={pressed} onShow={onShow && stored ? () => onShow("screenshot") : undefined}>
      {stored
        ? <img className="feedback-image-crop" src={attachmentURL(project, feedbackId, visual.attachment.id)} alt="" draggable={false} onError={() => setFailed(true)}
          style={{ width: `${view.width}%`, height: `${view.height}%`, left: `${view.left}%`, top: `${view.top}%` }} />
        : <ImageOffIcon className="feedback-image-gone" aria-hidden="true" />}
    </Cell>
  )
}

interface CellProps {
  aspect: number
  label: string
  description: string
  pressed: boolean
  onShow?: () => void
  children: ReactNode
}

// Cell is one side of the pair: it grows with its aspect, so both frames
// share one height across the row.
function Cell({ aspect, children, description, label, onShow, pressed }: CellProps) {
  const style: CSSProperties = { flexGrow: aspect }
  const frame = <span className="feedback-image-frame" style={{ aspectRatio: String(aspect) }}>{children}</span>
  const caption = <span className="feedback-image-label">{label}</span>
  if (!onShow) {
    return <span className="feedback-image-cell" style={style} role="img" aria-label={`${label}: ${description}`}>{frame}{caption}</span>
  }
  return (
    <Button variant="plain" size="inline" className="feedback-image-cell" style={style} aria-pressed={pressed}
      aria-label={`${label}: show ${description} on the stage`} title={`Show ${label.toLowerCase()} on the stage`} onClick={onShow}>
      {frame}{caption}
    </Button>
  )
}
