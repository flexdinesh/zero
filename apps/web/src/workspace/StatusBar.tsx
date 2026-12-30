import { formatBytes } from "../lib/format-bytes.ts"
import type { PageData } from "@zero/contracts"
import type { ReactNode } from "react"
import { projectUrl } from "../api/project-url.ts"
import { useProcessMetrics } from "./process-metrics.ts"
import { BoxIcon, CheckIcon, CopyIcon, LockIcon, SearchIcon, ServerIcon, SettingsIcon } from "lucide-react"
import { useClipboardCopy } from "../lib/clipboard.ts"
import { useDisclosureLayer } from "../lib/overlay-layers.ts"
import { BrandMark } from "../components/ui/brand-mark.tsx"
import { Button } from "../components/ui/button.tsx"
import { IconButton } from "../components/ui/icon-button.tsx"
import { lineRangeLabel, type LineRange } from "../lib/line-selection.ts"
import { settingsShortcutLabel } from "./shortcut-labels.ts"
import type { DiffStats } from "../features/source-control/diff-stats.ts"
import { DiffStatsText } from "../features/source-control/DiffStatsText.tsx"
import type { DiffLineTarget } from "../features/source-control/diff-line-selection.ts"
import type { ChangePosition } from "../features/source-control/diff-hunks.ts"
import type { LiveStatus } from "../api/events-contract.ts"
import { liveIndicator } from "../features/live-updates/live-updates.ts"
import { useServerPlace } from "../features/projects/ServerPlaceProvider.tsx"
import { machineLabel, zeroCommand } from "../lib/agent-place.ts"
import { editBlockReason, lockedRoot } from "../features/editing/edit-model.ts"
import { fileCountLabel, stoppedScanning, type Unscanned } from "./unscanned-model.ts"

// DiffStatus describes the active diff tab, which replaces document status.
export interface DiffStatus {
  lines: DiffLineTarget | null
  // change places a stepped change among its file's (decision 0124).
  change: ChangePosition | null
  path: string
  stats: DiffStats | null
  typeLabel: string
}

interface StatusBarProps {
  detail?: string
  diff?: DiffStatus
  isLoading: boolean
  lines?: LineRange | null
  // live is how the project is followed; null before the stream reports.
  live?: LiveStatus | null
  // navigation shows who answers code navigation for the open file.
  navigation?: ReactNode
  page: PageData
  // fileCount counts the project's files; null while its tree loads.
  fileCount: number | null
  // unscanned is set while the scan left folders unread (decision 0206).
  unscanned?: Unscanned | null
  error: string
  onSearch(): void
  onSettings(): void
  onHome?(): void
  // onReport opens Report a Problem from the error the panel shows.
  onReport?(): void
}

// PlaceIndicator names the machine a remote or sandbox window shows, as
// VS Code's remote indicator does, with what that means in a popover
// (decision 0187). A local window shows nothing.
function PlaceIndicator() {
  const place = useServerPlace()
  const layer = useDisclosureLayer()
  if (place.place === "local") return null
  const sandbox = place.place === "sandbox"
  const name = sandbox ? "Sandbox" : machineLabel(place)
  const heading = sandbox ? `Served from ${machineLabel(place)}` : `Served from ${name}`
  return (
    <details className="status-process status-place" data-place={place.place} onToggle={layer} onKeyDown={(event) => {
      if (event.key === "Escape") event.currentTarget.open = false
    }}>
      <summary title={`${heading}: run agents there`}>
        {sandbox ? <BoxIcon aria-hidden="true" /> : <ServerIcon aria-hidden="true" />}
        <span className="status-place-name">{name}</span>
      </summary>
      <div className="ui-popover status-process-panel status-place-panel">
        <strong>{heading}</strong>
        <p>{sandbox
          ? <>Run agents inside this sandbox. The CLI is <code>{zeroCommand(place)}</code>.</>
          : <>These files are on {name}, not on this computer. Run agents and zero commands there.</>}</p>
        <p>Copied prompts say where to run them.</p>
      </div>
    </details>
  )
}

// FileCount counts the project's files; while the scan left folders unread
// it adds how many, with why and Scan all in a popover (decision 0206).
function FileCount({ fileCount, unscanned }: { fileCount: number; unscanned: Unscanned | null }) {
  const layer = useDisclosureLayer()
  if (!unscanned) return <span className="status-file-count">{fileCountLabel(fileCount, 0)}</span>
  return (
    <details className="status-process status-file-count status-unscanned" onToggle={layer} onKeyDown={(event) => {
      if (event.key === "Escape") event.currentTarget.open = false
    }}>
      <summary title="Folders not scanned">{fileCountLabel(fileCount, unscanned.count)}</summary>
      <div className="ui-popover status-process-panel status-unscanned-panel">
        <strong>Not scanned</strong>
        <p>{stoppedScanning(unscanned.budget)}</p>
        {unscanned.budget > 0 && <Button variant="outline" size="sm" className="status-scan-all" onClick={(event) => {
          const details = event.currentTarget.closest("details")
          if (details) details.open = false
          unscanned.scanAll()
        }}>Scan all</Button>}
      </div>
    </details>
  )
}

export function StatusBar({ detail, diff, fileCount, unscanned = null, isLoading, error, lines, live, navigation, onSearch, onSettings, onHome, onReport, page }: StatusBarProps) {
  const metrics = useProcessMetrics()
  const liveState = live ? liveIndicator(live) : null
  const pathCopy = useClipboardCopy()
  const processLayer = useDisclosureLayer()
  const processTitle = metrics
    ? [
        "Zero process",
        metrics.memorySource === "rss"
          ? `Resident RAM: ${formatBytes(metrics.memoryBytes)}`
          : `Go runtime system memory: ${formatBytes(metrics.memoryBytes)}`,
        ...(metrics.cpuUsage === null ? [] : [`CPU: ${metrics.cpuUsage.toFixed(1)}%`]),
        `Goroutines: ${metrics.goroutines}`,
      ].join("\n")
    : undefined

  return (
    <footer className="status-bar">
      <div className="status-explorer" role="group" aria-label="File tree status">
        <a className="status-brand" href={page.project ? projectUrl("/", page.project) : "/"} aria-label="zero home" title="zero home" onClick={(event) => {
          if (!onHome || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onHome()
        }}><BrandMark /></a>
        <PlaceIndicator />
        <details className="status-process" onToggle={processLayer} onKeyDown={(event) => {
          if (event.key === "Escape") event.currentTarget.open = false
        }}>
          <summary className={`status-state${isLoading ? " loading" : error ? " failed" : ""}`} title="Process information">
            {isLoading ? "Loading…" : error ? "Error" : "Ready"}
          </summary>
          <div className="ui-popover status-process-panel">
            <strong>Zero process</strong>
            {error && <p>{error}</p>}
            {error && onReport && <Button variant="link" size="inline" className="status-report" onClick={onReport}>Report a problem…</Button>}
            {metrics ? <p>{processTitle?.split("\n").slice(1).map((line) => <span key={line}>{line}</span>)}</p>
              : <p>Process metrics unavailable.</p>}
          </div>
        </details>
        {liveState && (
          <span className="status-live" data-mode={liveState.mode} title={liveState.description}>
            <span aria-hidden="true">{liveState.label}</span>
            <span className="visually-hidden">{liveState.description}</span>
          </span>
        )}
        {lockedRoot(page.editBlocked) && (
          <span className="status-read-only" title={`${editBlockReason(page.editBlocked)}: files can't be edited`}>
            <LockIcon aria-hidden="true" />
            <span>Read-only</span>
            <span className="visually-hidden">: {editBlockReason(page.editBlocked)}</span>
          </span>
        )}
        <span className="status-grow" />
        {fileCount !== null && <FileCount fileCount={fileCount} unscanned={unscanned} />}
      </div>
      <div className="status-document" role="group" aria-label="Document status">
        <span className="status-path" title={diff?.path || page.selected || page.rootName}>
          {diff?.path || page.selected || page.rootName || "Zero"}
        </span>
        {(diff || (page.hasFile && page.selected)) && (
          <IconButton
            className="status-copy-path"
            size="bar"
            label="Copy path"
            title={pathCopy.status === "failed" ? "Copy failed" : undefined}
            tone={pathCopy.status === "copied" ? "success" : pathCopy.status === "failed" ? "destructive" : "default"}
            data-status={pathCopy.status}
            icon={pathCopy.status === "copied" ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
            onClick={() => { void pathCopy.copy(diff?.path ?? page.selected) }}
          />
        )}
        <Button className="status-search" variant="ghost" size="sm" aria-label="Find in files" title="Find in files" aria-keyshortcuts="Control+Shift+F Meta+Shift+F" onClick={onSearch}>
          <SearchIcon aria-hidden="true" />
          <span>Find in files</span>
          <kbd>{navigator.platform.includes("Mac") ? "⌘⇧F" : "Ctrl+Shift+F"}</kbd>
        </Button>
        <span className="status-grow" />
        {diff ? <>
          {diff.change && <span className="status-change">
            Change {diff.change.index.toLocaleString()} of {diff.change.count.toLocaleString()}
          </span>}
          {diff.lines && <span className="status-lines">
            {diff.lines.side === "old" ? `Old ${lineRangeLabel(diff.lines.range)}` : lineRangeLabel(diff.lines.range)}
          </span>}
          {diff.stats && <span className="status-diff-stats" title={`${diff.stats.additions.toLocaleString()} added, ${diff.stats.deletions.toLocaleString()} deleted lines`}>
            <DiffStatsText {...diff.stats} />
          </span>}
          {diff.typeLabel && <span className="status-file-type">{diff.typeLabel}</span>}
        </> : <>
          {page.hasFile && lines && <span className="status-lines">{lineRangeLabel(lines)}</span>}
          {page.hasFile && detail && <span className="status-document-detail">{detail}</span>}
          {page.hasFile && <span className="status-file-size">{formatBytes(page.fileSize)}</span>}
          {page.hasFile && navigation}
          {page.hasFile && page.documentType && (
            <span className="status-file-type">
              {page.binary && !page.documentType.previewKind ? "Binary" : page.documentType.label}
            </span>
          )}
        </>}
        <IconButton
          className="status-settings"
          size="bar"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+, Meta+,"
          label="Settings"
          title={`Settings (${settingsShortcutLabel})`}
          icon={<SettingsIcon aria-hidden="true" />}
          onClick={onSettings}
        />
        <span className="visually-hidden" role="status">
          {pathCopy.status === "copied" ? "Path copied" : pathCopy.status === "failed" ? "Copy failed" : ""}
        </span>
      </div>
    </footer>
  )
}
