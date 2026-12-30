import { ContextMenu } from "@base-ui/react/context-menu"
import { AppWindowIcon, GitCompareArrowsIcon, HouseIcon, ImageIcon, RouteIcon, XIcon } from "lucide-react"
import { useEffect, useRef, type KeyboardEvent, type MouseEvent } from "react"

import { FileIcon } from "../components/FileIcon.tsx"
import { Button } from "../components/ui/button.tsx"
import { IconButton } from "../components/ui/icon-button.tsx"
import { menuItemClass, menuPopupClass, menuPositionerClass, menuSeparatorClass } from "../components/ui/menu.ts"
import { desktopBridge } from "../lib/desktop-bridge.ts"
import { FILE_HISTORY_LABEL, isTabMenuAction, KEEP_OPEN_LABEL, REVEAL_LABEL, revealablePath, tabMenuItems, type TabMenuAction } from "./tab-menu.ts"
import { includesTab, sameTab, tabKey, type TabName, type WorkspaceTab } from "./workspace-tabs.ts"
import { OverlayLayer } from "../lib/overlay-layers.ts"

interface TabBarProps {
  active: WorkspaceTab | null
  tabs: readonly WorkspaceTab[]
  // preview is the walkthrough step's or visual thread's tab the next one
  // replaces (decisions 0113, 0182): its name is italic, and a double-click
  // or Keep Open pins it.
  preview: WorkspaceTab | null
  // name labels a tab; review tabs say what they compare.
  name(tab: WorkspaceTab): TabName
  // project is the tabs' project, for Reveal in File Manager.
  project: string
  onClose(tab: WorkspaceTab): void
  onCloseMany(tabs: readonly WorkspaceTab[]): void
  onSelect(tab: WorkspaceTab): void
  onPin(tab: WorkspaceTab): void
  // onShowHistory filters Source Control's commits to a working-tree file.
  onShowHistory(path: string): void
  // dirty marks a tab with unsaved changes (decision 0196).
  dirty?(tab: WorkspaceTab): boolean
}

export function TabBar({ active, dirty, name: tabName, onClose, onCloseMany, onPin, onSelect, onShowHistory, preview, project, tabs }: TabBarProps) {
  const tabList = useRef<HTMLDivElement>(null)
  // leaving is set when a menu action moves focus elsewhere, so the menu
  // does not return it to the tab.
  const leaving = useRef(false)
  const activeKey = active ? tabKey(active) : ""
  // The desktop app shows native tab menus and reveals files (decision 0081).
  const bridge = desktopBridge()
  const revealPath = bridge?.revealPath ?? null
  const showContextMenu = bridge?.showContextMenu ?? null

  // Keep the active tab visible in an overflowing strip, as editors do. Tabs
  // widen once the UI font loads; also reveal when the strip narrows. Include
  // the close action so the whole active tab remains reachable on phones.
  useEffect(() => {
    if (!activeKey) return
    const strip = tabList.current
    const target = Array.from(strip?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])
      .find((tab) => tab.dataset.tab === activeKey)?.closest<HTMLElement>(".buffer-tab")
    if (!target) return
    const reveal = () => target.scrollIntoView({ block: "nearest", inline: "nearest" })
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(target)
    if (strip) observer.observe(strip)
    return () => observer.disconnect()
  }, [activeKey, tabs.length])

  function focusTab(tab: WorkspaceTab | null) {
    const targets = tabList.current?.querySelectorAll<HTMLButtonElement>("[role=tab]")
    return Array.from(targets ?? []).find((target) => tab !== null && target.dataset.tab === tabKey(tab))
      ?? tabList.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?? document.getElementById("document-pane")
  }

  function closeFromMenu(closing: readonly WorkspaceTab[], tab: WorkspaceTab) {
    const index = tabs.findIndex((entry) => sameTab(entry, tab))
    const remaining = tabs.filter((entry) => !includesTab(closing, entry))
    const focus = includesTab(remaining, tab) ? tab
      : active && includesTab(remaining, active) ? active
      : tabs.slice(index + 1).find((entry) => includesTab(remaining, entry))
        ?? tabs.slice(0, index).reverse().find((entry) => includesTab(remaining, entry)) ?? null
    onCloseMany(closing)
    requestAnimationFrame(() => focusTab(focus)?.focus())
  }

  function reveal(tab: WorkspaceTab) {
    const path = revealablePath(tab)
    if (path !== null) revealPath?.(project, path)
  }

  function showHistory(tab: WorkspaceTab) {
    const path = revealablePath(tab)
    if (path === null) return
    leaving.current = true
    onShowHistory(path)
  }

  function runMenuAction(action: TabMenuAction, tab: WorkspaceTab, index: number) {
    if (action === "keep-open") onPin(tab)
    else if (action === "close") closeFromMenu([tab], tab)
    else if (action === "close-others") closeFromMenu(tabs.filter((entry) => !sameTab(entry, tab)), tab)
    else if (action === "close-right") closeFromMenu(tabs.slice(index + 1), tab)
    else if (action === "close-all") closeFromMenu(tabs, tab)
    else if (action === "file-history") showHistory(tab)
    else reveal(tab)
  }

  function openNativeMenu(event: MouseEvent<HTMLDivElement>, tab: WorkspaceTab, index: number) {
    if (!showContextMenu) return
    event.preventDefault()
    void showContextMenu(tabMenuItems(tab, index, tabs.length, revealPath !== null, sameTab(tab, preview)), event.clientX, event.clientY).then((id) => {
      if (isTabMenuAction(id)) runMenuAction(id, tab, index)
      else focusTab(tab)?.focus()
      // A native menu has no final focus to skip.
      leaving.current = false
    })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault()
      const bounds = event.currentTarget.getBoundingClientRect()
      event.currentTarget.dispatchEvent(new MouseEvent("contextmenu", {
        bubbles: true, cancelable: true, clientX: bounds.left, clientY: bounds.bottom,
      }))
      return
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault()
      const tab = tabs[index]
      if (tab) onClose(tab)
      return
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const offset = event.key === "ArrowLeft" ? -1 : 1
    const nextIndex = (index + offset + tabs.length) % tabs.length
    const next = tabs[nextIndex]
    if (next) onSelect(next)
  }

  return (
    <div className="buffer-tabs" data-scrollbar="none" role="tablist" aria-label="Open documents" ref={tabList}>
      {tabs.map((tab, index) => {
        const selected = sameTab(tab, active)
        const previewing = sameTab(tab, preview)
        const unsaved = dirty?.(tab) ?? false
        const { label: name, title } = tabName(tab)
        const className = `buffer-tab${selected ? " active" : ""}`
        const content = (
          <>
            <Button
              className="buffer-tab-target"
              variant="plain"
              size="inline"
              role="tab"
              data-tab={tabKey(tab)}
              aria-haspopup="menu"
              aria-controls="document-pane"
              aria-selected={selected}
              title={previewing ? `${title}\nPreview: the next one opened replaces it. Double-click to keep it open.` : unsaved ? `${title}\nUnsaved changes` : title}
              data-preview={previewing || undefined}
              onClick={() => onSelect(tab)}
              onDoubleClick={previewing ? () => onPin(tab) : undefined}
              onKeyDown={(event) => handleKeyDown(event, index)}
            >
              {tab.kind === "review" ? <GitCompareArrowsIcon className="file-icon" aria-hidden="true" />
                : tab.kind === "walkthrough" ? <RouteIcon className="file-icon" aria-hidden="true" />
                : tab.kind === "welcome" ? <HouseIcon className="file-icon" aria-hidden="true" />
                : tab.kind === "browser" ? <AppWindowIcon className="file-icon" aria-hidden="true" />
                : tab.kind === "screen" ? <ImageIcon className="file-icon" aria-hidden="true" />
                : <FileIcon path={tab.path} />}
              <span>{name}</span>
              {unsaved && <span className="visually-hidden">, unsaved changes</span>}
            </Button>
            <IconButton
              className="buffer-tab-close"
              size="xs"
              label={unsaved ? `Close ${title} (unsaved changes)` : `Close ${title}`}
              icon={<><span className="tab-dirty-dot" aria-hidden="true" /><XIcon aria-hidden="true" /></>}
              onClick={() => onClose(tab)}
            />
          </>
        )
        if (showContextMenu) {
          return (
            <div key={tabKey(tab)} className={className} data-dirty={unsaved || undefined} onContextMenu={(event) => openNativeMenu(event, tab, index)}>
              {content}
            </div>
          )
        }
        return (
          <ContextMenu.Root key={tabKey(tab)}>
            <ContextMenu.Trigger className={className} data-dirty={unsaved || undefined}>
              {content}
            </ContextMenu.Trigger>
            <ContextMenu.Portal>
              <ContextMenu.Positioner className={menuPositionerClass} sideOffset={2}>
                <ContextMenu.Popup className={menuPopupClass} aria-label={`Tab actions for ${name}`}
                  finalFocus={() => {
                    if (!leaving.current) return focusTab(tab)
                    leaving.current = false
                    return false
                  }}>
                  {previewing && <>
                    <ContextMenu.Item className={menuItemClass} onClick={() => onPin(tab)}>
                      {KEEP_OPEN_LABEL}
                    </ContextMenu.Item>
                    <ContextMenu.Separator className={menuSeparatorClass} />
                  </>}
                  <ContextMenu.Item className={menuItemClass} onClick={() => closeFromMenu([tab], tab)}>
                    Close
                  </ContextMenu.Item>
                  <ContextMenu.Item className={menuItemClass} disabled={tabs.length < 2}
                    onClick={() => closeFromMenu(tabs.filter((entry) => !sameTab(entry, tab)), tab)}>
                    Close Others
                  </ContextMenu.Item>
                  <ContextMenu.Item className={menuItemClass} disabled={index === tabs.length - 1}
                    onClick={() => closeFromMenu(tabs.slice(index + 1), tab)}>
                    Close to the Right
                  </ContextMenu.Item>
                  <ContextMenu.Separator className={menuSeparatorClass} />
                  <ContextMenu.Item className={menuItemClass} onClick={() => closeFromMenu(tabs, tab)}>
                    Close All
                  </ContextMenu.Item>
                  {revealablePath(tab) !== null && <>
                    <ContextMenu.Separator className={menuSeparatorClass} />
                    <ContextMenu.Item className={menuItemClass} onClick={() => showHistory(tab)}>
                      {FILE_HISTORY_LABEL}
                    </ContextMenu.Item>
                    {revealPath && (
                      <ContextMenu.Item className={menuItemClass} onClick={() => reveal(tab)}>
                        {REVEAL_LABEL}
                      </ContextMenu.Item>
                    )}
                  </>}
                  <OverlayLayer />
                </ContextMenu.Popup>
              </ContextMenu.Positioner>
            </ContextMenu.Portal>
          </ContextMenu.Root>
        )
      })}
    </div>
  )
}
