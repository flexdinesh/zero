import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react"
import type { NavigationLocation } from "@zero/contracts"

import { ConfirmDialog, type ConfirmRequest } from "../../components/ui/confirm-dialog.tsx"
import type { LanguageServerSetting } from "../../settings/settings.ts"
import type { DocumentMode } from "../documents/DocumentModeToggle.tsx"
import type { SourceNavigation } from "../documents/SourceDocument.tsx"
import { navigationEligibility, type NavigationKind } from "./code-navigation.ts"
import { NavigationDialog } from "./NavigationDialog.tsx"
import { languageServerAccess } from "./navigation-status.ts"
import { NavigationStatusPanel, type NavigationStatusPanelProps } from "./NavigationStatusPanel.tsx"
import type { SourceTarget } from "./source-position.ts"
import { useCodeNavigation } from "./use-code-navigation.ts"
import { useNavigationStatus } from "./use-navigation-status.ts"
import { useProjectTrust } from "./use-project-trust.ts"

export interface NavigationCaret {
  path: string
  target: SourceTarget
}

type NavigationCommand = (kind: NavigationKind) => void
type StatusDetails = Pick<NavigationStatusPanelProps, "status" | "access" | "onCheck" | "onTrust">
const SourceContext = createContext<SourceNavigation | null | undefined>(undefined)
const StatusContext = createContext<StatusDetails | undefined>(undefined)

const trustRequest: ConfirmRequest = {
  title: "Trust this project?",
  detail: "Language servers can run code from this project.",
  confirmLabel: "Trust",
  cancelLabel: "Not now",
}

interface NavigationProviderProps {
  children: ReactNode
  project: string
  path: string
  textFile: boolean
  languageServers: LanguageServerSetting
  source: boolean
  supported: boolean
  mode: DocumentMode | null
  isLoading: boolean
  caret: RefObject<NavigationCaret | null>
  openLocation(location: NavigationLocation): void
  registerCommand(command: NavigationCommand | null): void
}

// One project owner. Polling and navigation dialogs update their consumers,
// while the workspace children retain their parent's identity.
export function NavigationProvider({ children, project, path, textFile, languageServers, source, supported, mode, isLoading, caret, openLocation, registerCommand }: NavigationProviderProps) {
  const { trusted, trust } = useProjectTrust(project)
  const access = languageServerAccess(languageServers, trusted)
  const { status, check, refresh } = useNavigationStatus(project, path, textFile, access === "allowed")
  // A navigation that trust continues started before the status it ends with.
  const latestRefresh = useRef(refresh)
  useLayoutEffect(() => { latestRefresh.current = refresh }, [refresh])
  const settled = useCallback(() => latestRefresh.current(), [])
  const { panel, request, explain, close } = useCodeNavigation(project, openLocation, settled)
  // waiting is the navigation the trust prompt holds back.
  const [waiting, setWaiting] = useState<{ kind: NavigationKind; target: SourceTarget } | null>(null)
  const reason = navigationEligibility(source, supported, access !== "off", status)
  const navigable = reason === ""
  const navigation = useMemo((): SourceNavigation | null => navigable ? {
    onPoint(target) { caret.current = { path, target } },
    onNavigate(kind, target) {
      if (target) caret.current = { path, target }
      const remembered = caret.current?.path === path ? caret.current.target : null
      if (!remembered) explain(kind, "Click a name in the code first, then try again.")
      else if (access === "allowed") request(kind, path, remembered)
      else {
        close()
        setWaiting({ kind, target: remembered })
      }
    },
  } : null, [access, caret, close, explain, navigable, path, request])
  const run = useCallback((kind: NavigationKind) => {
    if (navigation) navigation.onNavigate(kind, null)
    else explain(kind, reason)
  }, [explain, navigation, reason])
  useLayoutEffect(() => {
    registerCommand(run)
    return () => registerCommand(null)
  }, [registerCommand, run])
  const dismiss = useCallback(() => {
    close()
    setWaiting(null)
  }, [close])
  // The setting, not the access: trust continues a navigation.
  useEffect(() => { dismiss() }, [dismiss, path, mode, languageServers])
  useEffect(() => { if (isLoading) dismiss() }, [dismiss, isLoading])
  const continueTrusted = () => {
    trust()
    setWaiting(null)
    if (waiting) request(waiting.kind, path, waiting.target)
  }
  const openResult = useCallback((location: NavigationLocation) => { close(); openLocation(location) }, [close, openLocation])
  const details = useMemo(() => ({ status, access, onCheck: check, onTrust: trust }), [access, check, status, trust])
  return <SourceContext.Provider value={navigation}><StatusContext.Provider value={details}>
    {children}
    <ConfirmDialog request={waiting ? trustRequest : null} onConfirm={continueTrusted} onCancel={() => setWaiting(null)} />
    <NavigationDialog panel={panel} onClose={close} onOpen={openResult} />
  </StatusContext.Provider></SourceContext.Provider>
}

export function useSourceNavigation(): SourceNavigation | undefined {
  const navigation = useContext(SourceContext)
  if (navigation === undefined) throw new Error("useSourceNavigation requires NavigationProvider")
  return navigation ?? undefined
}

export function NavigationStatus({ onOpenSetting }: Pick<NavigationStatusPanelProps, "onOpenSetting">) {
  const details = useContext(StatusContext)
  if (details === undefined) throw new Error("NavigationStatus requires NavigationProvider")
  return <NavigationStatusPanel {...details} onOpenSetting={onOpenSetting} />
}
