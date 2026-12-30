import { FolderOpenIcon, SearchIcon, XIcon } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react"

import type { ProjectsResponse } from "@zero/contracts"
import { Button } from "../../components/ui/button.tsx"
import { IconButton } from "../../components/ui/icon-button.tsx"
import { Kbd } from "../../components/ui/kbd.tsx"
import { ListRow } from "../../components/ui/list-row.tsx"
import { Chevron } from "../../components/ui/section-toggle.tsx"
import { TextField } from "../../components/ui/text-field.tsx"
import { readMemory, rememberedProjects } from "../../workspace/workspace-memory.ts"
import { OptionIcon, OptionPath } from "./ProjectOption.tsx"
import { launcherLines, launcherSections, shortIdentity } from "./project-list.ts"
import type { ProjectRow } from "./project-picker.ts"

interface ProjectLauncherProps {
  // response is null until projects are listed; the card paints before.
  response: ProjectsResponse | null
  // last is the project last opened, listed first and picked by Enter.
  last: string
  // identity lists only the checkouts of that repository (decision 0188).
  identity: string
  // status is the caller's loading or error line, shown above the rows.
  status: ReactNode
  onOpen(project: string): void
  // onOpenFolder browses the server's disk, where the server allows it.
  onOpenFolder?(): void
}

// ProjectLauncher is the choose-project page's list (decision 0224): one
// search field that keeps the focus, arrow keys over the rows, and Enter.
export function ProjectLauncher({ response, last, identity, status, onOpen, onOpenFolder }: ProjectLauncherProps) {
  const [query, setQuery] = useState("")
  const [activeKey, setActiveKey] = useState("")
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const remembered = useMemo(() => rememberedProjects(readMemory()), [])
  const sections = useMemo(() => response ? launcherSections(response, remembered, last, query, identity) : [], [identity, last, query, remembered, response])
  const lines = launcherLines(sections, expanded)
  const active = lines.find((line) => line.row.key === activeKey) ?? lines[0]
  const grouped = lines.some((line) => line.group)
  const trimmed = query.trim()

  // Moving by key scrolls the row into view; the first row needs no scroll.
  useEffect(() => {
    if (activeKey) list.current?.querySelector(`[data-key="${CSS.escape(activeKey)}"]`)?.scrollIntoView({ block: "nearest" })
  }, [activeKey])

  function search(value: string) {
    setQuery(value)
    setActiveKey("")
  }

  function expand(group: string, show: boolean) {
    setExpanded((existing) => {
      const next = new Set(existing)
      if (show) next.add(group)
      else next.delete(group)
      return next
    })
    // A hidden worktree cannot stay active; its repository takes over.
    if (!show && active?.group === group) setActiveKey(`group:${group}`)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (!active) return
      const step = event.key === "ArrowDown" ? 1 : -1
      setActiveKey(lines[(lines.indexOf(active) + step + lines.length) % lines.length]?.row.key ?? "")
    } else if (event.key === "Enter") {
      if (!active) return
      event.preventDefault()
      onOpen(active.row.id)
    } else if (event.key === "Escape" && query) {
      event.preventDefault()
      event.stopPropagation()
      search("")
    } else if (query === "" && active?.group && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      event.preventDefault()
      expand(active.group, event.key === "ArrowRight")
    }
  }

  const option = (row: ProjectRow, label: string, brief: boolean, trailing?: ReactNode) => (
    <LauncherOption row={row} label={label} active={row === active?.row} brief={brief} trailing={trailing}
      onOpen={() => onOpen(row.id)} onHover={() => setActiveKey(row.key)} />
  )
  return (
    <div className="project-launcher">
      <TextField variant="palette" inputRef={input} icon={<SearchIcon aria-hidden="true" />} type="text" autoComplete="off" spellCheck={false}
        placeholder="Search projects" aria-label="Search projects" autoFocus
        role="combobox" aria-expanded={lines.length > 0} aria-controls="project-launcher-list" aria-autocomplete="list"
        aria-activedescendant={active ? optionID(active.row) : undefined}
        value={query} onChange={(event) => search(event.target.value)} onKeyDown={onKeyDown}
        trailing={query && <IconButton size="xs" label="Clear search" icon={<XIcon aria-hidden="true" />}
          onClick={() => { search(""); input.current?.focus() }} />} />
      <div className="project-launcher-status" role="status" aria-live="polite">
        {status || (response && trimmed && sections.length === 0 ? `No projects match “${trimmed}”.` : "")}
      </div>
      {/* Rows take the pointer, never the focus: typing always searches. */}
      <div ref={list} id="project-launcher-list" className="project-launcher-list" role="listbox" aria-label="Projects"
        onMouseDown={(event: MouseEvent) => event.preventDefault()}>
        {sections.map((section, index) => (
          <div key={`${index}:${section.title}`} role="group" aria-label={section.title} className="project-launcher-group">
            <h2 className="project-launcher-title" aria-hidden="true">{section.title}</h2>
            {section.rows.map(({ row, worktrees, label }) => {
              const shown = worktrees.length > 0 && expanded.has(row.group)
              return (
                <div key={row.key} role="presentation">
                  <div className="project-launcher-row" role="presentation">
                    {option(row, label, section.last, section.last && row === active?.row && <Kbd>Enter</Kbd>)}
                    {worktrees.length > 0 && (
                      <Button variant="plain" size="sm" className="project-launcher-worktrees" tabIndex={-1} aria-expanded={shown}
                        aria-label={`${shown ? "Hide" : "Show"} ${label} worktrees`} onClick={() => expand(row.group, !shown)}>
                        {worktrees.length} worktrees<Chevron />
                      </Button>
                    )}
                  </div>
                  {shown && worktrees.map((member) => (
                    <div key={member.key} className="project-launcher-row project-launcher-worktree" role="presentation">{option(member, member.name, false)}</div>
                  ))}
                </div>
              )
            })}
          </div>
        ))}
      </div>
      <footer className="project-launcher-footer">
        <span className="project-launcher-keys" aria-hidden="true">
          <span><Kbd>↑</Kbd><Kbd>↓</Kbd> move</span>
          {grouped && <span><Kbd>→</Kbd> worktrees</span>}
          <span><Kbd>Enter</Kbd> open</span>
        </span>
        {onOpenFolder && <Button variant="ghost" onClick={onOpenFolder}><FolderOpenIcon aria-hidden="true" />Open folder…</Button>}
      </footer>
    </div>
  )
}

function optionID(row: ProjectRow): string {
  return `launcher-option-${row.key}`
}

interface LauncherOptionProps {
  row: ProjectRow
  label: string
  active: boolean
  // brief leaves the path to the tooltip: a branch already tells a worktree.
  brief: boolean
  trailing: ReactNode
  onOpen(): void
  onHover(): void
}

function LauncherOption({ row, label, active, brief, trailing, onOpen, onHover }: LauncherOptionProps) {
  const identity = shortIdentity(row.identity)
  return (
    <ListRow id={optionID(row)} density="pick" role="option" data-key={row.key} active={active} aria-selected={active}
      aria-disabled={row.disabled || undefined} className={row.disabled ? "project-option disabled" : "project-option"} title={row.path}
      onClick={row.disabled ? undefined : onOpen} onMouseMove={row.disabled || active ? undefined : onHover}>
      <OptionIcon row={row} />
      {row.repository && row.projectKind !== "opened" && <span className="project-option-meta">{row.repository} ›</span>}
      <span className="project-option-name">{label}</span>
      {row.branch && row.branch !== label && <span className="project-launcher-branch">{row.branch}</span>}
      {!brief && row.location && row.location !== row.name && row.location !== label && <OptionPath path={row.location} title={row.path} />}
      <span className="project-option-grow" />
      {row.disabled && <span className={row.problem ? "project-option-meta project-option-problem" : "project-option-meta"} title={row.problem || undefined}>{row.note}</span>}
      {trailing || (identity && <span className="project-launcher-identity" title={row.identity}>{identity}</span>)}
    </ListRow>
  )
}
