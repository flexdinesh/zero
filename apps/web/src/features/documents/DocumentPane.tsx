import { Activity, type KeyboardEvent, type ReactNode, type RefObject } from "react"

import { Button } from "@/components/ui/button"
import { StatusMessage } from "@/components/ui/notice"

import { BinaryDocument, TooLargeDocument } from "./BinaryDocument.tsx"
import { FormatErrorNotice, LargeFileNotice, SnapshotNotice } from "./DocumentNotice.tsx"
import { DocumentPreview } from "./DocumentPreview.tsx"
import type { DocumentView } from "./document-view.ts"
import { FormattedDocument } from "./FormattedDocument.tsx"
import { handleImageKey, ImageDocument } from "./ImageDocument.tsx"
import {
  SourceDocument, type LineSelection, type SourceAnnotation, type SourceBlame, type SourceChanges, type SourceComments,
} from "./SourceDocument.tsx"
import { useSourceNavigation } from "../navigation/NavigationProvider.tsx"
import type { PageData } from "@zero/contracts"
import { projectUrl } from "../../api/project-url.ts"
import { FolderProblem } from "../projects/FolderProblem.tsx"
import { isFolderProblem } from "../projects/folder-problem.ts"
import type { ImageViewer } from "./use-image-viewer.ts"
import { useDelayedFlag } from "../../lib/use-delayed-flag.ts"
import { isSelectAll, isTextField, selectSpan } from "../../lib/select-all.ts"

interface DocumentPaneProps {
  // diff is a review tab's content, shown instead of the page's file while
  // diffShown; otherwise it stays mounted, hidden, keeping its state.
  diff?: ReactNode
  diffShown?: boolean
  // walkthrough is the open walkthrough tab's content, shown without a file.
  walkthrough?: ReactNode
  // welcome is the Welcome tab's content, shown without a file.
  welcome?: ReactNode
  // browser is the Browser tab's content, shown without a file (decision
  // 0184); it fills the pane.
  browser?: ReactNode
  // screen is a visual thread's screen tab, shown without a file (decision
  // 0182); it fills the pane.
  screen?: ReactNode
  // empty fills the pane while no tab is open.
  empty?: ReactNode
  // edit is Edit mode's surface for the page's file (decision 0196): it
  // replaces the file's view, and stays while a dirty buffer's file is
  // gone from disk.
  edit?: ReactNode
  // sourceAnnotation is a zone in Source, e.g. a walkthrough's narration.
  sourceAnnotation?: SourceAnnotation
  // sourceChanges marks the file's uncommitted changes in Source's gutter.
  sourceChanges?: SourceChanges
  // sourceComments are feedback threads and the comment composer in Source.
  sourceComments?: SourceComments
  // sourceBlame shows the active line's blame in Source.
  sourceBlame?: SourceBlame
  hasData: boolean
  image: ImageViewer
  isLoading: boolean
  documentPending: boolean
  lineSelection: LineSelection
  loadError: string
  main: RefObject<HTMLElement | null>
  navigate(href: string): void
  onChooseProject(): void
  // onLeaveProject lands on the next served project, after this project's
  // root stopped being served.
  onLeaveProject(): void
  page: PageData
  retry(): void
  wordWrap: boolean
  view: DocumentView
}

// selectPage answers Select All in the pane that Source has not (decision
// 0174): it selects the view's `data-select-all` text, such as a rendered
// preview, and nothing in views without one.
function selectPage(event: KeyboardEvent<HTMLElement>): boolean {
  if (event.defaultPrevented || !isSelectAll(event) || isTextField(event.target)) return false
  event.preventDefault()
  const text = event.currentTarget.querySelector("[data-select-all]")
  if (text) selectSpan(text, text)
  return true
}

function fileName(path: string): string {
  return path.split("/").at(-1) || path
}

export function DocumentPane({
  diff, diffShown = true, edit, empty, hasData, image, isLoading, lineSelection, loadError, main, navigate, onChooseProject, onLeaveProject, page, retry, sourceAnnotation,
  sourceBlame, sourceChanges, sourceComments, view, walkthrough, welcome, browser, screen, documentPending, wordWrap,
}: DocumentPaneProps) {
  const showLoading = useDelayedFlag(documentPending, 150)
  const showDiff = !documentPending && Boolean(diff) && diffShown && !loadError && !page.projectUnavailable && !page.error
  const showEdit = !documentPending && Boolean(edit) && !showDiff && !loadError && !page.projectUnavailable
  const viewKind = showEdit ? "edit" : documentPending || loadError || page.error ? "none" : showDiff ? "diff" : walkthrough ? "walkthrough" : screen ? "screen" : welcome ? "welcome" : browser ? "browser" : view.kind

  return (
    <main
      className={viewKind === "edit" ? "edit-mode" : viewKind === "source" || viewKind === "format" || viewKind === "diff" ? "source-mode" : viewKind === "image" ? "image-mode" : viewKind === "screen" ? "screen-mode" : viewKind === "browser" ? "browser-mode" : undefined}
      id="document-pane"
      ref={main}
      tabIndex={-1}
      aria-busy={isLoading}
      onKeyDown={(event) => {
        if (selectPage(event)) return
        if (viewKind === "image") handleImageKey(event, image)
      }}
    >
      {/* First, so the diff virtualizer finds it as the pane's content. */}
      {diff && <Activity mode={showDiff ? "visible" : "hidden"}>{diff}</Activity>}
      {documentPending ? (
        showLoading ? <StatusMessage className="document-loading">Loading file…</StatusMessage> : null
      ) : showDiff ? null : showEdit ? (
        edit
      ) : loadError ? (
        <div className="error" role="alert">
          <p>{loadError}</p>
          <Button type="button" variant="outline" onClick={retry}>Try again</Button>
        </div>
      ) : page.projectUnavailable && !page.project ? (
        <div className="empty">
          <p>No folder is open.</p>
          <Button type="button" variant="outline" onClick={onChooseProject}>Open a folder</Button>
        </div>
      ) : page.projectUnavailable ? (
        <div className="error project-unavailable" role="alert">
          <p>The project <code>{page.project}</code> is unavailable. It may have been moved or deleted.</p>
          <Button type="button" variant="outline" onClick={onChooseProject}>Choose another project</Button>
        </div>
      ) : page.error && isFolderProblem(page.errorCode) ? (
        <FolderProblem project={page.project} roots={page.roots} message={page.error} code={page.errorCode ?? ""}
          onChooseProject={onChooseProject} onStopped={onLeaveProject} />
      ) : page.error ? (
        <div className="error" role="alert">{page.error}</div>
      ) : walkthrough ? (
        walkthrough
      ) : screen ? (
        screen
      ) : welcome ? (
        welcome
      ) : browser ? (
        browser
      ) : view.kind === "none" ? (
        hasData ? empty : null
      ) : sourceAnnotation && view.kind !== "source" ? (
        <div className="annotated-document">
          <div className="document-annotation">{sourceAnnotation.render(null)}</div>
          <PageView image={image} lineSelection={lineSelection} navigate={navigate} page={page}
            view={view} wordWrap={wordWrap} />
        </div>
      ) : (
        <PageView image={image} lineSelection={lineSelection} navigate={navigate} page={page}
          sourceAnnotation={sourceAnnotation} sourceBlame={sourceBlame} sourceChanges={sourceChanges} sourceComments={sourceComments}
          view={view} wordWrap={wordWrap} />
      )}
    </main>
  )
}

interface PageViewProps {
  image: ImageViewer
  lineSelection: LineSelection
  navigate(href: string): void
  page: PageData
  sourceAnnotation?: SourceAnnotation
  sourceBlame?: SourceBlame
  sourceChanges?: SourceChanges
  sourceComments?: SourceComments
  view: DocumentView
  wordWrap: boolean
}

// PageView is the page's file in its chosen view.
function PageView({
  image, lineSelection, navigate, page, sourceAnnotation, sourceBlame, sourceChanges, sourceComments, view, wordWrap,
}: PageViewProps) {
  const sourceNavigation = useSourceNavigation()
  const label = page.documentType?.label ?? "File"
  // The server declares the highlight language and the size limit.
  const language = page.highlightDisabled ? null : page.documentType?.language ?? null
  return view.kind === "binary" ? (
        <BinaryDocument name={fileName(page.selected)} size={page.fileSize} />
      ) : view.kind === "tooLarge" ? (
        <TooLargeDocument name={fileName(page.selected)} size={page.fileSize} />
      ) : view.kind === "image" ? (
        <ImageDocument
          key={page.selected}
          name={fileName(page.selected)}
          src={projectUrl("/api/raw", page.project, page.selected)}
          viewer={image}
        />
      ) : view.kind === "preview" ? (
        page.previewError ? (
          <div className="error" role="alert">
            <p>Could not render this preview: {page.previewError}</p>
            <p>Switch to Source to read the original file.</p>
          </div>
        ) : <DocumentPreview key={page.selected} html={page.content} navigate={navigate} findable />
      ) : view.kind === "format" ? (
        page.at ? (
          <div className="source-stack">
            <SnapshotNotice at={page.at} />
            <FormattedDocument key={page.selected} text={view.text} language={language} label={`${label} formatted`} wordWrap={wordWrap} />
          </div>
        ) : <FormattedDocument key={page.selected} text={view.text} language={language} label={`${label} formatted`} wordWrap={wordWrap} />
      ) : view.kind === "source" ? (
        <div className="source-stack">
          {page.at && <SnapshotNotice at={page.at} />}
          {page.previewDisabled && <LargeFileNotice size={page.fileSize} searchExcluded={page.searchExcluded} />}
          {view.formatError && <FormatErrorNotice reason={view.formatError} />}
          <SourceDocument key={page.selected} source={page.source} language={language} label={`${label} source`}
            selection={lineSelection} navigation={sourceNavigation} annotation={sourceAnnotation} changes={sourceChanges}
            comments={page.at ? undefined : sourceComments} blame={sourceBlame} wordWrap={wordWrap} findable />
        </div>
      ) : null
}
