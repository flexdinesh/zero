import {
  useNavigate,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"

import { FolderGit2Icon, PanelLeftIcon } from "lucide-react"
import { IconButton } from "./components/ui/icon-button.tsx"
import { OverlayScrollbars } from "./components/ui/overlay-scrollbars.tsx"
import { ProjectPicker } from "./features/projects/ProjectPicker.tsx"
import type { PickerOpenOptions } from "./features/projects/project-picker.ts"
import { DocumentModeToggle, type DocumentMode } from "./features/documents/DocumentModeToggle.tsx"
import { DocumentPane } from "./features/documents/DocumentPane.tsx"
import { documentView, resolveDocumentMode } from "./features/documents/document-view.ts"
import { FileTree } from "./features/explorer/FileTree.tsx"
import { ImageZoomControls } from "./features/documents/ImageZoomControls.tsx"
import { clampLineRange, lineAnchor, parseLineAnchor, splitSourceLines, type LineRange } from "./lib/line-selection.ts"
import type { NavigationLocation, PageData } from "@zero/contracts"
import {
  emptyPage,
  isPageLoadResult,
  type PageLoadResult,
} from "./api/page-data.ts"
import type { SearchMatch } from "./features/search/search-engine.ts"
import { SearchSidebarView } from "./features/search/SearchView.tsx"
import { Sidebar, sidebarViewName } from "./workspace/Sidebar.tsx"
import { SidebarBody } from "./workspace/SidebarBody.tsx"
import { SourceControlSidebarView } from "./features/source-control/SourceControlView.tsx"
import { DeferredReview, releaseLoadedDiffResources } from "./features/source-control/DeferredReview.tsx"
import type { HunkStep, ReviewAnnotation, ReviewStatus, RevealRequest } from "./features/source-control/ReviewDocument.tsx"
import { DiffToolbar } from "./features/source-control/DiffToolbar.tsx"
import { countedLines } from "./features/source-control/diff-stats.ts"
import type { CollapseRequest } from "./features/source-control/FilesTree.tsx"
import {
  branchCompare, compareKey, compareSearch, isLiveCompare, parseReviewFragment, reviewFragment, reviewScope, routeCompare, sameCompare,
  workingCompare, type Compare, type CompareContext,
} from "./features/source-control/compare.ts"
import { uncommittedPaths } from "./features/source-control/compare-files.ts"
import { splitMinimumWidth, stepDiffOptions, type DiffOptions, type DiffStyle } from "./features/source-control/diff-options.ts"
import { ReviewFilesButton, ReviewRail, ReviewSheet } from "./features/source-control/ReviewFilesLayout.tsx"
import { onBaseBranch } from "./features/source-control/source-control-panes.ts"
import { useBranchStack } from "./features/source-control/use-branch-stack.ts"
import { useNarrowElement } from "./lib/use-narrow-element.ts"
import { useChanges } from "./features/source-control/use-changes.ts"
import { useChangeMarkers } from "./features/source-control/use-change-markers.ts"
import { markerLine } from "./features/source-control/change-markers.ts"
import { useCommitting } from "./features/source-control/use-committing.ts"
import { useCommits } from "./features/source-control/use-commits.ts"
import { useCompareData } from "./features/source-control/use-compare-data.ts"
import { useDiffOptions } from "./features/source-control/use-diff-options.ts"
import { useRefs } from "./features/source-control/use-refs.ts"
import { useReviewViewed } from "./features/source-control/use-review-viewed.ts"
import { releaseHighlightResources } from "./highlighting/use-highlighted-lines.ts"
import { useSourceControlCommands, useSourceControlQuery } from "./features/source-control/SourceControlProvider.tsx"
import { filePaths } from "./api/page-data.ts"
import { isCommitHash } from "./lib/commit-hash.ts"
import {
  browserTab, browserTabID, browserTabIDs, documentKey, documentTab, includesTab, nextBrowserTab, reviewTab, screenTab, tabKey, tabName, tabSearch, walkthroughTab,
  welcomeTab,
  type TabFeatures, type WorkspaceTab,
} from "./workspace/workspace-tabs.ts"
import { FindBar } from "./features/find/FindBar.tsx"
import { FindButton } from "./features/find/FindButton.tsx"
import { FindProvider, type FindCommands } from "./features/find/FindProvider.tsx"
import { FindRuler } from "./features/find/FindRuler.tsx"
import { WorkspaceEmptyState } from "./workspace/EmptyWorkspace.tsx"
import type { EmptyWorkspaceAction, EmptyWorkspaceInput } from "./workspace/empty-workspace.ts"
import { WelcomeTab } from "./features/welcome/WelcomeTab.tsx"
import type { WelcomeAction } from "./features/welcome/welcome-model.ts"
import { SettingsDialog, type OpenSettings } from "./settings/SettingsDialog.tsx"
import { ColorThemePicker } from "./workspace/ColorThemePicker.tsx"
import { CommandPalette, type CommandPaletteOptions } from "./workspace/CommandPalette.tsx"
import { QuickOpen, type QuickOpenOptions } from "./features/quick-open/QuickOpen.tsx"
import type { NavigationKind } from "./features/navigation/code-navigation.ts"
import type { CommandAction } from "./workspace/commands.ts"
import { ReportProblemDialog } from "./features/diagnostics/ReportProblemDialog.tsx"
import { BrowserTab } from "./features/review/BrowserTab.tsx"
import { BrowserView } from "./features/review/BrowserView.tsx"
import { browserTabName, browserTabNames } from "./features/review/browser-model.ts"
import { samePage } from "./features/review/review-model.ts"
import { useBrowserComments } from "./features/review/use-browser-comments.ts"
import { focusBrowserLater, useBrowserCommands, useProjectBrowser } from "./features/review/use-project-browser.ts"
import { browserAvailable, browserTabsAvailable, desktopAppName, experimentalEnabled } from "./lib/desktop-bridge.ts"
import type { SourceChanges } from "./features/documents/SourceDocument.tsx"
import { NavigationProvider, NavigationStatus, type NavigationCaret } from "./features/navigation/NavigationProvider.tsx"
import { useSettings } from "./settings/SettingsProvider.tsx"
import { uiScale } from "./settings/settings.ts"
import { treeRowHeight } from "./components/ui/tree-rows.ts"
import { SidebarResizer } from "./workspace/SidebarResizer.tsx"
import { StatusBar, type DiffStatus } from "./workspace/StatusBar.tsx"
import { TitleBar } from "./workspace/TitleBar.tsx"
import type { CompareData } from "./features/source-control/use-compare-data.ts"
import { TabBar } from "./workspace/TabBar.tsx"
import { NavigationButtons } from "./workspace/NavigationButtons.tsx"
import { RecentLocations } from "./workspace/RecentLocations.tsx"
import { projectName } from "./workspace/navigation-history.ts"
import { entryKey, useNavigationHistory } from "./workspace/navigation-history-store.ts"
import { useNavigationKeys } from "./workspace/use-navigation-keys.ts"
import { useSelectAllGuard } from "./workspace/use-select-all-guard.ts"
import { useDocumentFormats } from "./features/documents/use-document-format.ts"
import { useDelayedFlag } from "./lib/use-delayed-flag.ts"
import { useDocumentNavigation } from "./features/documents/use-document-navigation.ts"
import { useDocumentWorkspace } from "./workspace/use-document-workspace.ts"
import { pendingDocumentPage, usePendingDocument } from "./workspace/use-pending-document.ts"
import { useImageViewer } from "./features/documents/use-image-viewer.ts"
import { usePreviewPreference } from "./features/documents/use-preview-preference.ts"
import { useProjectMemory } from "./workspace/use-project-memory.ts"
import { useDesktopCloseTab } from "./workspace/use-desktop-close-tab.ts"
import { useDesktopOpenFolder } from "./workspace/use-desktop-open-folder.ts"
import { useDesktopReportProblem } from "./workspace/use-desktop-report-problem.ts"
import { SearchProvider, type SearchCommands } from "./features/search/SearchProvider.tsx"
import type { LiveChange } from "./api/events-contract.ts"
import { liveTargets } from "./features/live-updates/live-updates.ts"
import { useLiveUpdates } from "./features/live-updates/use-live-updates.ts"
import { useProjectTree } from "./workspace/use-project-tree.ts"
import type { Unscanned } from "./workspace/unscanned-model.ts"
import { awaitsRead } from "./workspace/tree-graft.ts"
import type { FileLookup } from "./workspace/workspace-memory.ts"
import { usePresence } from "./features/live-updates/use-presence.ts"
import { useNotificationSync } from "./features/notifications/use-notification-sync.ts"
import { useSidebar } from "./workspace/use-sidebar.ts"
import { StepMarker } from "./features/walkthrough/Narration.tsx"
import { NarrationPanel } from "./features/walkthrough/NarrationPanel.tsx"
import { WalkthroughsView } from "./features/walkthrough/WalkthroughsView.tsx"
import { WalkthroughTab } from "./features/walkthrough/WalkthroughTab.tsx"
import { useNarrationCollapsed } from "./features/walkthrough/use-narration-collapsed.ts"
import { useWalkthroughSession } from "./features/walkthrough/use-walkthrough-session.ts"
import {
  missingStep, routeStep, routeWalkthrough, stepCheck, stepLabel, stepRoute, stepTarget, uncheckedStep, type StepCheck, type StepRoute,
} from "./features/walkthrough/walkthrough-steps.ts"
import { stepPrompt } from "./features/walkthrough/agent-instructions.ts"
import { shareableOrigin } from "./lib/shareable-origin.ts"
import type { SourceAnnotation } from "./features/documents/SourceDocument.tsx"
import { FeedbackSidebarView } from "./features/feedback/FeedbackView.tsx"
import { ServerPlaceProvider } from "./features/projects/ServerPlaceProvider.tsx"
import { ViewOnlyProvider } from "./features/projects/ViewOnlyProvider.tsx"
import { routeFeedback, routeThread, screenRoute, threadTitle, type ThreadRoute } from "./features/feedback/feedback-model.ts"
import { useFeedback } from "./features/feedback/use-feedback.ts"
import { useFeedbackView } from "./features/feedback/use-feedback-view.ts"
import { ScreenThreadTab } from "./features/feedback/ScreenThreadTab.tsx"
import { isVisualThread, visualPlace } from "./features/feedback/visual-model.ts"
import { useReviewFeedback } from "./features/feedback/use-review-feedback.tsx"
import { useSourceFeedback } from "./features/feedback/use-source-feedback.tsx"
import { useSourceBlame } from "./features/blame/use-source-blame.tsx"
import { ConfirmDialog } from "./components/ui/confirm-dialog.tsx"
import { EditButton, EditToolbar } from "./features/editing/EditControls.tsx"
import { EditSurface } from "./features/editing/EditSurface.tsx"
import { useEditing } from "./features/editing/use-editing.ts"

// ScreenRoute is a routed visual thread: thread of feedback.
interface ScreenRoute {
  feedback: string
  thread: number
}

// routeTab is the tab a route shows: a review, a document (a snapshot with
// at), a walkthrough's own tab, a visual thread's screen tab, Welcome, or
// a Browser tab (browser, its id; 0 for none), else none.
function routeTab(
  review: WorkspaceTab | null, documentPath: string, at: string, walkthrough: string, screen: ScreenRoute | null, welcome: boolean,
  browser: number,
): WorkspaceTab | null {
  if (review) return review
  if (documentPath) return documentTab(documentPath, at)
  if (walkthrough) return walkthroughTab(walkthrough)
  if (screen) return screenTab(screen.feedback, screen.thread)
  if (welcome) return welcomeTab()
  return browser ? browserTab(browser) : null
}

// reviewStatusBar describes the file holding selected lines, else the
// review's current file.
function reviewStatusBar(status: ReviewStatus | null, currentFile: string, data: CompareData | null): DiffStatus | undefined {
  const path = status?.path ?? currentFile
  if (!path) return undefined
  const stats = data?.stats?.byPath.get(path)
  return {
    path,
    lines: status?.target ?? null,
    change: status?.change ?? null,
    stats: countedLines(stats),
    typeLabel: status?.typeLabel ?? "",
  }
}

function initialPage(result: PageLoadResult): PageData | null {
  return result.kind === "page" ? result.page : null
}

function activePageResult(matches: readonly { loaderData?: unknown }[]): PageLoadResult | null {
  for (let index = matches.length - 1; index >= 0; index--) {
    const loaderData: unknown = matches[index]?.loaderData
    if (isPageLoadResult(loaderData)) return loaderData
  }
  return null
}

interface AppProps {
  project: string
}

// App is one project's workspace. Mount it keyed by project so switching
// projects resets transient state, then restores remembered tabs and folders.
export function App({ project }: AppProps) {
  const navigate = useNavigate()
  const router = useRouter()
  // Back and Forward follow the window's history across projects (decision 0131).
  const { log: historyLog, store: historyStore } = useNavigationHistory()
  const routed = useRouterState({ select: (state) => activePageResult(state.matches) })
  const result = routed?.kind === "page" && routed.page.project !== project ? null : routed
  const isLoading = useRouterState({ select: (state) => state.isLoading })
  const pendingDocument = usePendingDocument(project)
  const pendingFile = pendingDocument !== null
  const hash = useRouterState({ select: (state) => state.location.hash })
  const lineRange = useMemo(() => parseLineAnchor(hash), [hash])
  // A review tab routes without a path as /view?review=working,
  // ?review=branch (&base=, &head=), ?commit=<hash>, or
  // ?from=<hash>&to=<hash>; its page carries only the tree, and #f=<path>
  // names the current file.
  const searchPath = useSearch({ strict: false, select: (search) => typeof search.path === "string" ? search.path : "" })
  const searchAt = useSearch({ strict: false, select: (search) => typeof search.at === "string" ? search.at : "" })
  const searchReview = useSearch({ strict: false, select: (search) => search.review === "working" || search.review === "branch" ? search.review : "" })
  const searchBase = useSearch({ strict: false, select: (search) => typeof search.base === "string" ? search.base : "" })
  const searchHead = useSearch({ strict: false, select: (search) => typeof search.head === "string" ? search.head : "" })
  const searchUncommitted = useSearch({ strict: false, select: (search) => search.uncommitted === 1 ? 1 : undefined })
  const searchCommit = useSearch({ strict: false, select: (search) => isCommitHash(search.commit) ? search.commit : "" })
  const searchFrom = useSearch({ strict: false, select: (search) => isCommitHash(search.from) ? search.from : "" })
  const searchTo = useSearch({ strict: false, select: (search) => isCommitHash(search.to) ? search.to : "" })
  const reviewRoute = useMemo(() => {
    const compare = routeCompare({
      path: searchPath, review: searchReview, base: searchBase, head: searchHead, uncommitted: searchUncommitted, commit: searchCommit,
      from: searchFrom, to: searchTo,
    })
    return compare ? reviewTab(compare) : null
  }, [searchBase, searchCommit, searchFrom, searchHead, searchPath, searchReview, searchTo, searchUncommitted])
  const reviewCompare = !pendingDocument && reviewRoute?.kind === "review" ? reviewRoute.compare : null
  // wt=<id> follows a walkthrough, at step=<n>; without a path or review the
  // route is the walkthrough's own tab (decision 0047).
  const searchWalkthrough = useSearch({ strict: false, select: (search) => routeWalkthrough(search.wt) ?? "" })
  const searchStep = useSearch({ strict: false, select: (search) => routeStep(search.step) })
  const walkthroughRoute = !searchPath && !reviewRoute ? searchWalkthrough : ""
  // The Browser tab and screen tabs exist only where the desktop app's
  // experimental features offer them (decision 0184): elsewhere their routes
  // open nothing and their remembered tabs stay closed.
  const tabFeatures = useMemo((): TabFeatures => ({ browser: browserAvailable(), browserTabs: browserTabsAvailable(), screens: experimentalEnabled() }), [])
  // fb=<id> reveals the Feedback view at that feedback; with thread=<n> and
  // without a path, review, or walkthrough, the route is that visual
  // thread's screen tab (decision 0182).
  const searchFeedback = useSearch({ strict: false, select: (search) => routeFeedback(search.fb) ?? "" })
  const searchThread = useSearch({ strict: false, select: (search) => routeThread(search.thread) ?? 0 })
  const screenRouted = useMemo((): ScreenRoute | null => tabFeatures.screens && !searchPath && !reviewRoute && !walkthroughRoute
    && searchFeedback && searchThread
    ? { feedback: searchFeedback, thread: searchThread }
    : null, [reviewRoute, searchFeedback, searchPath, searchThread, tabFeatures, walkthroughRoute])
  // welcome=1 alone routes the Welcome tab (decision 0052).
  const searchWelcome = useSearch({ strict: false, select: (search) => search.welcome === 1 })
  const welcomeRoute = !searchPath && !reviewRoute && !walkthroughRoute && !screenRouted && searchWelcome
  // browser=<n> alone routes the project's Browser tab n (decisions 0184,
  // 0195); 0 for none. An app without a page per tab offers tab 1 only.
  const searchBrowser = useSearch({ strict: false, select: (search) => browserTabID(search.browser) ?? 0 })
  const browserRoute = tabFeatures.browser && !searchPath && !reviewRoute && !walkthroughRoute && !screenRouted && !welcomeRoute
    && (searchBrowser === 1 || tabFeatures.browserTabs) ? searchBrowser : 0
  const openSearch = useRef<() => void>(() => {})
  const searchCommands = useRef<SearchCommands | null>(null)
  const openFiles = useRef<() => void>(() => {})
  const openQuickOpen = useRef<(options?: QuickOpenOptions) => void>(() => {})
  const openProjects = useRef<(options?: PickerOpenOptions) => void>(() => {})
  const openSettings = useRef<OpenSettings>(() => {})
  const openCommands = useRef<(options?: CommandPaletteOptions) => void>(() => {})
  const openColorTheme = useRef<() => void>(() => {})
  const openRecent = useRef<() => void>(() => {})
  const openReport = useRef<() => void>(() => {})
  const openBrowserCommand = useRef<(focus: boolean) => void>(() => {})
  const newBrowserTabCommand = useRef<() => void>(() => {})
  const stepHunk = useRef<HunkStep>(() => {})
  const [lastPage, setLastPage] = useState<PageData | null>(() => result ? initialPage(result) : null)
  useEffect(() => {
    if (result?.kind === "page") setLastPage(result.page)
  }, [result])
  // The tree loads apart from documents, so the workspace shows before a
  // large folder's scan (decision 0192); the route starts it beside the page
  // (decision 0193).
  // A tree that took in unread folders' files makes search reread: it
  // covers what the scan read (decision 0206).
  const searchVisible = useRef(false)
  const treeGrew = useCallback(() => searchCommands.current?.markStale(searchVisible.current), [])
  const projectTree = useProjectTree(project, { onGrow: treeGrew })
  const treeFileList = useMemo(() => projectTree.tree ? filePaths(projectTree.tree.tree) : null, [projectTree.tree])
  // treeLookup holds the tree's files and, as held, files in folders the
  // scan has not read yet: a tab or link to one stays (decision 0206).
  const treeLookup = useMemo((): FileLookup | null => {
    const tree = projectTree.tree
    if (!tree || treeFileList === null) return null
    const files = new Set(treeFileList)
    return { has: (path) => files.has(path) || awaitsRead(tree.tree, path) }
  }, [projectTree.tree, treeFileList])

  const registerSearch = useCallback((commands: SearchCommands | null) => {
    searchCommands.current = commands
    openSearch.current = commands?.open ?? (() => {})
  }, [])
  const findCommands = useRef<FindCommands | null>(null)
  const registerFind = useCallback((commands: FindCommands | null) => {
    findCommands.current = commands
  }, [])
  const registerHunkStep = useCallback((step: HunkStep | null) => {
    stepHunk.current = step ?? (() => {})
  }, [])
  const registerFiles = useCallback((open: (() => void) | null) => {
    openFiles.current = open ?? (() => {})
  }, [])
  const registerQuickOpen = useCallback((open: ((options?: QuickOpenOptions) => void) | null) => {
    openQuickOpen.current = open ?? (() => {})
  }, [])
  const findFile = useCallback(() => openQuickOpen.current(), [])
  // `>` in Quick Open opens the palette; Backspace there comes back (decision 0145).
  const showCommandsFrom = useCallback((query: string, returnFocus: HTMLElement | null) => {
    openCommands.current({ query, returnFocus })
  }, [])
  const showFilesFrom = useCallback((returnFocus: HTMLElement | null) => {
    openQuickOpen.current({ returnFocus })
  }, [])
  const registerProjects = useCallback((open: ((options?: PickerOpenOptions) => void) | null) => {
    openProjects.current = open ?? (() => {})
  }, [])
  const registerSettings = useCallback((open: OpenSettings | null) => {
    openSettings.current = open ?? (() => {})
  }, [])
  const registerCommands = useCallback((open: ((options?: CommandPaletteOptions) => void) | null) => {
    openCommands.current = open ?? (() => {})
  }, [])
  const registerColorTheme = useCallback((open: (() => void) | null) => {
    openColorTheme.current = open ?? (() => {})
  }, [])
  const registerRecent = useCallback((open: (() => void) | null) => {
    openRecent.current = open ?? (() => {})
  }, [])
  const showRecent = useCallback(() => openRecent.current(), [])
  useNavigationKeys(historyStore, showRecent)
  useSelectAllGuard()
  const registerReport = useCallback((open: (() => void) | null) => {
    openReport.current = open ?? (() => {})
  }, [])
  const reportProblem = useCallback(() => openReport.current(), [])
  useDesktopReportProblem(reportProblem)
  const runNavigation = useRef<(kind: NavigationKind) => void>(() => {})
  const registerNavigation = useCallback((command: ((kind: NavigationKind) => void) | null) => {
    runNavigation.current = command ?? (() => {})
  }, [])
  const walkthroughCommands = useRef({ move: (_direction: 1 | -1) => {}, close: () => {}, present: () => {} })
  const openWelcomeCommand = useRef(() => {})
  const fileHistoryCommand = useRef(() => {})
  const lineBlameCommand = useRef(() => {})
  const sidebar = useSidebar()
  const { reveal: revealSidebar } = sidebar
  // feedbackVersion rereads feedback: an announcement, a change on disk
  // (locations move), or a write on this page (decision 0120).
  const [feedbackVersion, setFeedbackVersion] = useState(0)
  const rereadFeedback = useCallback(() => setFeedbackVersion((version) => version + 1), [])
  const feedbackView = useFeedbackView({
    project, version: feedbackVersion, shown: sidebar.visibleView === "feedback", onChanged: rereadFeedback,
  })
  const { show: showFeedback } = feedbackView
  const listedFeedback = feedbackView.session.feedback?.id ?? ""
  const revealedFeedback = useRef("")
  useEffect(() => {
    if (!searchFeedback || searchFeedback === revealedFeedback.current) return
    revealedFeedback.current = searchFeedback
    // A screen tab opened from the list keeps the view as it is; on phones
    // the view would cover the tab.
    if (searchThread && listedFeedback === searchFeedback) return
    showFeedback(searchFeedback)
    if (!searchThread || !sidebar.mobile) revealSidebar("feedback")
  }, [listedFeedback, revealSidebar, searchFeedback, searchThread, showFeedback, sidebar.mobile])
  const showOutdatedFeedback = useCallback((id: string, path: string) => {
    showFeedback(id, path)
    revealSidebar("feedback")
  }, [revealSidebar, showFeedback])
  const revealExplorer = useCallback(() => revealSidebar("explorer"), [revealSidebar])
  const revealSearch = useCallback(() => revealSidebar("search"), [revealSidebar])
  const sourceControlActive = sidebar.visibleView === "source-control"
  // A live review rereads its compare like an open Source Control view.
  const reviewLive = reviewCompare !== null && isLiveCompare(reviewCompare)
  const changes = useChanges(project, sourceControlActive || reviewCompare?.kind === "working" || welcomeRoute)
  const sourceControlQuery = useSourceControlQuery()
  const sourceControlCommands = useSourceControlCommands()
  const stack = useBranchStack(project, sourceControlActive, sourceControlQuery.base)
  // On the base branch itself, commits list all history (decision 0040).
  const allOnly = onBaseBranch(stack.result?.branch ?? "", stack.result?.base ?? "")
  const commits = useCommits(project, sourceControlActive || reviewLive, allOnly ? "all" : sourceControlQuery.range,
    sourceControlQuery.base, sourceControlQuery.filter)
  // showFileHistory filters Commits to a file and reveals them (decision 0114).
  const { showFileHistory: filterToFile, focusHistory } = sourceControlCommands
  const showFileHistory = useCallback((path: string) => {
    filterToFile(path, !sidebar.mobile)
    revealSidebar("source-control")
  }, [filterToFile, revealSidebar, sidebar.mobile])
  const { refresh: refreshChanges } = changes
  const { refresh: refreshCommits } = commits
  const { refresh: refreshStack } = stack
  const onCommitted = useCallback(() => {
    refreshChanges()
    refreshCommits()
    refreshStack()
  }, [refreshChanges, refreshCommits, refreshStack])
  const committing = useCommitting(project, { active: sourceControlActive || reviewCompare?.kind === "working", changes, onCommitted })
  const refs = useRefs(project)
  const chooseProject = useCallback(() => openProjects.current(), [])
  const chooseWorktree = useCallback(() => openProjects.current({ worktrees: true }), [])
  const chooseFolder = useCallback(() => openProjects.current({ browse: true }), [])

  const documentPending = pendingDocument !== null && (result?.kind !== "page"
    || result.page.selected !== pendingDocument.path || result.page.at !== pendingDocument.at)
  const loadedPage = result?.kind === "page" ? result.page : lastPage ?? emptyPage
  const page = useMemo(() => documentPending && pendingDocument ? pendingDocumentPage(loadedPage, pendingDocument) : loadedPage,
    [documentPending, loadedPage, pendingDocument])
  const hasData = result?.kind === "page" || lastPage !== null
  const loadError = !documentPending && result?.kind === "failure" ? result.message : ""
  const routedPage = !documentPending && result?.kind === "page" ? result.page : null
  const routedDocument = searchPath
  const routedAt = searchAt
  const routedTab = useMemo(() => routeTab(reviewRoute, routedDocument, routedAt, walkthroughRoute, screenRouted, welcomeRoute, browserRoute),
    [browserRoute, reviewRoute, routedAt, routedDocument, screenRouted, walkthroughRoute, welcomeRoute])
  const activeDocument = pendingDocument?.path ?? routedDocument
  const activeAt = pendingDocument?.at ?? routedAt
  const activeTab = useMemo(() => routeTab(pendingFile ? null : reviewRoute, activeDocument, activeAt, walkthroughRoute, screenRouted, welcomeRoute,
    browserRoute), [activeAt, activeDocument, browserRoute, pendingFile, reviewRoute, screenRouted, walkthroughRoute, welcomeRoute])
  // pageKey keys the document's mode, format, and scroll.
  const pageKey = documentKey(page.selected, page.at)
  const { main, prepareDocumentNavigation, navigateToDocument, navigateToHref,
    forgetDocumentScroll, resetDocumentScroll, reread } = useDocumentNavigation(project, page, isLoading, loadError,
    reviewCompare ? compareKey(reviewCompare) : "")
  // A walkthrough step opens its document or review as the preview tab
  // (decision 0113), and a visual thread its screen tab (decision 0182).
  const workspace = useDocumentWorkspace(activeTab, pendingDocument?.preview
    ?? ((searchWalkthrough !== "" && searchStep !== undefined && !walkthroughRoute) || (screenRouted !== null && !pendingFile)))
  // A screen tab reads its feedback with the Feedback view when the view
  // shows it, else on its own.
  const screenFeedback = screenRouted?.feedback ?? ""
  const listedScreen = screenFeedback !== "" && listedFeedback === screenFeedback
  const ownScreenSession = useFeedback({
    project, id: screenFeedback, compare: null, version: feedbackVersion, enabled: screenFeedback !== "" && !listedScreen, onChanged: rereadFeedback,
  })
  const screenSession = listedScreen ? feedbackView.session : ownScreenSession
  const listedThreads = feedbackView.session.feedback
  const screenThreads = ownScreenSession.feedback
  const { setDocumentMode, toggleWordWrap } = workspace
  // Edit mode (decision 0196) holds the document tab's buffer.
  const editShowSource = useCallback(() => setDocumentMode(pageKey, "source"), [pageKey, setDocumentMode])
  const editFocusPane = useCallback(() => main.current?.focus({ preventScroll: true }), [main])
  const { pin: pinActiveTab } = workspace
  const editPin = useCallback(() => { if (activeTab) pinActiveTab(activeTab) }, [activeTab, pinActiveTab])
  const editing = useEditing({
    project, page, routed: routedPage, documentShown: activeTab?.kind === "document" && !activeTab.at && !documentPending,
    lineRange, reread, pin: editPin, showSource: editShowSource, focusPane: editFocusPane,
  })
  const editingShown = editing.session !== null
  // The project's Browser tabs and view share their guests (decisions 0184,
  // 0195). The view follows the Browser tab that shows, else the one shown
  // last, else the first open, else tab 1.
  const openBrowserTabs = useMemo(() => browserTabIDs(workspace.tabs), [workspace.tabs])
  const [lastBrowserTab, setLastBrowserTab] = useState(0)
  useEffect(() => {
    if (browserRoute) setLastBrowserTab(browserRoute)
  }, [browserRoute])
  const followedBrowserTab = browserRoute || (openBrowserTabs.includes(lastBrowserTab) ? lastBrowserTab : openBrowserTabs[0] ?? 1)
  const projectBrowser = useProjectBrowser(project, followedBrowserTab, openBrowserTabs)
  const previewPreference = usePreviewPreference(project)
  const { settings } = useSettings()
  const openRemembered = useCallback((tab: WorkspaceTab) => {
    void navigate({ to: "/view", search: tabSearch(project, tab), hash: "", replace: true })
  }, [navigate, project])
  useProjectMemory({
    project,
    page: routedPage,
    files: treeLookup,
    active: routedTab,
    tabs: workspace.tabs,
    welcome: settings.showWelcome === "on",
    features: tabFeatures,
    restore: workspace.restore,
    drop: workspace.drop,
    openRemembered,
  })
  const showSourceAfterFormatFailure = useCallback((key: string) => setDocumentMode(key, "source"), [setDocumentMode])
  const { get: formatResult, request: requestFormat } = useDocumentFormats(project, showSourceAfterFormatFailure)
  // A line anchor (#L12) opens Source unless the tab already chose a view.
  const documentMode = resolveDocumentMode(page, workspace.modes.get(pageKey) ?? (lineRange ? "source" : previewPreference.preferredMode))
  const formatState = formatResult(page.selected, page.source, page.at)
  const view = documentView(page, documentMode, formatState)
  const defaultWordWrap = settings.wordWrap === "on"
  const canWrap = activeTab?.kind === "document" && !documentPending && !loadError && !page.error && !page.projectUnavailable
    && (view.kind === "source" || view.kind === "format" || editingShown)
  const wordWrap = canWrap ? workspace.wordWrap.get(pageKey) ?? defaultWordWrap : null
  const runCommand = useCallback((action: CommandAction) => {
    if (action.kind === "open-welcome") openWelcomeCommand.current()
    else if (action.kind === "show-file-history") fileHistoryCommand.current()
    else if (action.kind === "show-line-blame") lineBlameCommand.current()
    else if (action.kind === "walkthrough-step") walkthroughCommands.current.move(action.direction)
    else if (action.kind === "walkthrough-exit") walkthroughCommands.current.close()
    else if (action.kind === "walkthrough-present") walkthroughCommands.current.present()
    else if (action.kind === "go-to-file") openQuickOpen.current()
    else if (action.kind === "go-to-definition") runNavigation.current("definition")
    else if (action.kind === "find-references") runNavigation.current("references")
    else if (action.kind === "go-back") historyStore.go(-1)
    else if (action.kind === "go-forward") historyStore.go(1)
    else if (action.kind === "recent-locations") openRecent.current()
    else if (action.kind === "select-color-theme") openColorTheme.current()
    else if (action.kind === "report-problem") openReport.current()
    else if (action.kind === "browser-location") openBrowserCommand.current(true)
    else if (action.kind === "browser-new-tab") newBrowserTabCommand.current()
    else if (action.kind === "toggle-word-wrap") {
      if (wordWrap !== null) toggleWordWrap(pageKey, defaultWordWrap)
    } else if (action.kind === "find") findCommands.current?.open()
    else if (action.kind === "find-step") findCommands.current?.step(action.direction)
    else openSettings.current(action.kind === "open-setting" ? action.setting : undefined)
  }, [defaultWordWrap, historyStore, pageKey, toggleWordWrap, wordWrap])
  const formatPending = view.kind === "source" && view.formatPending
  const formatSlow = useDelayedFlag(formatPending, 150)
  const image = useImageViewer(page.selected)
  const showImage = view.kind === "image" && !loadError && !page.error
  const needsFormat = documentMode === "format" && formatState === undefined
  useEffect(() => {
    if (needsFormat) requestFormat(page.selected, page.source, page.at)
  }, [needsFormat, page.at, page.selected, page.source, requestFormat])
  // A review's Open File shows the Explorer beside the file on desktop; the
  // mobile drawer stays closed and a hidden sidebar stays hidden (decision 0132).
  const { hidden: sidebarHidden, mobile: mobileSidebar } = sidebar
  const openReviewFile = useCallback((path: string) => {
    navigateToDocument(path)
    if (!mobileSidebar && !sidebarHidden) revealSidebar("explorer")
  }, [mobileSidebar, navigateToDocument, revealSidebar, sidebarHidden])

  // Walkthrough steps open ordinary routes with wt and step added.
  const goStep = useCallback((route: StepRoute, focusDocument: boolean) => {
    if (focusDocument) prepareDocumentNavigation()
    void navigate({ to: "/view", search: { ...route.search }, hash: route.hash })
  }, [navigate, prepareDocumentNavigation])
  const leaveWalkthrough = useRef<() => void>(() => {})
  const leaveStep = useCallback(() => leaveWalkthrough.current(), [])
  const walkthroughs = useWalkthroughSession({
    project, routeId: searchWalkthrough, routeStep: searchStep, go: goStep, leave: leaveStep,
  })
  // Present mode hides the workspace chrome around the followed walkthrough;
  // Escape, before anything else, ends it.
  const [presentRequested, setPresentRequested] = useState(false)
  const presenting = presentRequested && walkthroughs.walkthrough !== null
  const visibleSidebarView = presenting && !mobileSidebar ? null : sidebar.visibleView
  const walkthroughsShown = visibleSidebarView === "walkthroughs"
  const { goTo: goToStep, position: stepPosition, markListSeen } = walkthroughs
  useEffect(() => {
    if (walkthroughsShown) markListSeen()
  }, [markListSeen, walkthroughsShown])
  const present = useCallback(() => {
    if (!walkthroughs.walkthrough) return
    setPresentRequested(true)
    if (!walkthroughs.routed) goToStep(stepPosition)
  }, [goToStep, stepPosition, walkthroughs.routed, walkthroughs.walkthrough])
  const { close: closeSession } = walkthroughs
  const { pin: pinTab } = workspace
  const closeWalkthrough = useCallback(() => {
    setPresentRequested(false)
    pinTab()
    closeSession()
  }, [closeSession, pinTab])
  // showWalkthroughList leaves the walkthrough for the list of them.
  const showWalkthroughList = useCallback(() => {
    closeWalkthrough()
    revealSidebar("walkthroughs")
  }, [closeWalkthrough, revealSidebar])
  const { finish: finishSession } = walkthroughs
  const finishWalkthrough = useCallback(() => {
    setPresentRequested(false)
    finishSession()
  }, [finishSession])
  useEffect(() => {
    if (!presenting) return
    const stop = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return
      event.preventDefault()
      event.stopPropagation()
      setPresentRequested(false)
    }
    document.addEventListener("keydown", stop, true)
    return () => document.removeEventListener("keydown", stop, true)
  }, [presenting])
  // Presenting, plain arrows, Space, and Page Up/Down step as slides do
  // (decision 0113); text fields and open dialogs keep their keys.
  const presentKeys = useRef({ advance: walkthroughs.advance, move: walkthroughs.move })
  useLayoutEffect(() => { presentKeys.current = { advance: walkthroughs.advance, move: walkthroughs.move } })
  useEffect(() => {
    if (!presenting) return
    const step = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || document.querySelector("dialog[open]")) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role=tab], [role=option], [role=listbox]"))) return
      // Space presses a focused control rather than stepping.
      const space = event.key === " " && !(target instanceof HTMLElement && target.closest("button, a[href]"))
      const forward = event.key === "ArrowRight" || event.key === "PageDown" || (space && !event.shiftKey)
      const back = event.key === "ArrowLeft" || event.key === "PageUp" || (space && event.shiftKey)
      if (!forward && !back) return
      event.preventDefault()
      if (forward) presentKeys.current.advance()
      else presentKeys.current.move(-1)
    }
    document.addEventListener("keydown", step)
    return () => document.removeEventListener("keydown", step)
  }, [presenting])
  useLayoutEffect(() => {
    walkthroughCommands.current = {
      move: (direction) => { if (direction === 1) walkthroughs.advance(); else walkthroughs.move(direction) },
      close: closeWalkthrough,
      present,
    }
  })
  // Opening a walkthrough's link shows its steps beside the code on desktop;
  // phones keep the drawer closed.
  const revealedWalkthrough = useRef("")
  useEffect(() => {
    if (!searchWalkthrough || searchWalkthrough === revealedWalkthrough.current) return
    revealedWalkthrough.current = searchWalkthrough
    if (!mobileSidebar) revealSidebar("walkthroughs")
  }, [mobileSidebar, revealSidebar, searchWalkthrough])
  // Line selections keep the step, so its narration stays.
  const stepSearch = useMemo(() => walkthroughs.routed && searchStep !== undefined
    ? { wt: searchWalkthrough, step: searchStep }
    : {}, [searchStep, searchWalkthrough, walkthroughs.routed])

  // The last review stays mounted, hidden, while another tab shows, so
  // returning to it keeps its scroll, open files, selection, and rail without
  // rereading its diffs (decision 0048). hash is its last fragment.
  const [keptReview, setKeptReview] = useState<{ project: string; compare: Compare; hash: string } | null>(null)
  if (reviewCompare && !isLoading
    && (keptReview?.project !== project || !sameCompare(keptReview.compare, reviewCompare) || keptReview.hash !== hash)) {
    setKeptReview({ project, compare: reviewCompare, hash })
  }
  const kept = keptReview?.project === project
    && workspace.tabs.some((tab) => tab.kind === "review" && sameCompare(tab.compare, keptReview.compare)) ? keptReview : null
  // shownReview is the active review, else the kept one behind another tab.
  const shownReview = reviewCompare ?? kept?.compare ?? null
  const workingData = useCompareData(project, workingCompare, changes, commits)
  const reviewData = useCompareData(project, shownReview, changes, commits)
  // Commit, range, and branch reviews show their files in a rail beside the
  // diffs; Uncommitted's files are the sidebar's list.
  const reviewRail = reviewCompare !== null && reviewCompare.kind !== "working"
  const shownRail = shownReview !== null && shownReview.kind !== "working"
  // Split needs room in the diff area itself, not just the window.
  const diffNarrow = useNarrowElement(main, splitMinimumWidth) || sidebar.mobile
  const diffOptions = useDiffOptions()
  const viewed = useReviewViewed(project, page.identity)
  const isViewed = viewed.isViewed
  const reviewStats = reviewData?.stats?.byPath
  // railViewed marks a review file viewed in the Files rail and sheet.
  const railViewed = useCallback((path: string) => isViewed(path, reviewStats?.get(path)?.blob ?? ""), [isViewed, reviewStats])
  // A pending navigation's location already carries the next route's hash;
  // the review keeps the fragment it last resolved until then.
  const keptShown = kept !== null && shownReview !== null && sameCompare(kept.compare, shownReview)
  const reviewHash = keptShown && (!reviewCompare || isLoading) ? kept.hash : hash
  const fragment = useMemo(() => shownReview ? parseReviewFragment(reviewHash) : null, [reviewHash, shownReview])
  // The fragment's file is the review's current file: the last one asked for
  // by a click, key, step, or link. Scrolling never changes it (decision 0137).
  const currentFile = fragment?.path ?? ""
  const [reviewStatus, setReviewStatus] = useState<ReviewStatus | null>(null)
  const [expandRequest, setExpandRequest] = useState<CollapseRequest | null>(null)
  const [anyFileExpanded, setAnyFileExpanded] = useState(true)
  const treeFiles = useMemo((): FileLookup => treeLookup ?? new Set<string>(), [treeLookup])

  // openReview opens a compare's review tab; focusDocument moves focus to it.
  // lines selects lines in path, as a change marker does (decision 0115).
  // A path is an explicit request to reveal that file, even one the review
  // already selects and the user scrolled away from (decision 0135).
  const [revealRequest, setRevealRequest] = useState<RevealRequest>({ id: 0, path: "" })
  const openReview = useCallback((compare: Compare, focusDocument: boolean, path = "", lines: Parameters<typeof reviewFragment>[1] = null) => {
    if (reviewCompare && sameCompare(compare, reviewCompare) && !path) {
      if (focusDocument) main.current?.focus({ preventScroll: true })
      return
    }
    if (path) setRevealRequest((request) => ({ id: request.id + 1, path }))
    if (focusDocument) prepareDocumentNavigation()
    // The kept review returns at the fragment it still shows.
    const keptHash = kept && sameCompare(compare, kept.compare) ? kept.hash : ""
    void navigate({ to: "/view", search: { project, ...compareSearch(compare) }, hash: path ? reviewFragment(path, lines) : keptHash,
      replace: Boolean(reviewCompare && sameCompare(compare, reviewCompare)) })
    if (focusDocument && reviewCompare && sameCompare(compare, reviewCompare)) main.current?.focus({ preventScroll: true })
  }, [kept, main, navigate, prepareDocumentNavigation, project, reviewCompare])
  // HEAD's branch review switches between committed changes and committed
  // plus uncommitted ones in place: the tab keeps its slot and current file
  // (decision 0051).
  const { replaceTab } = workspace
  const changeReviewScope = useCallback((uncommitted: boolean) => {
    if (!reviewCompare || reviewScope(reviewCompare) === null || reviewCompare.kind !== "branch") return
    const next = branchCompare(reviewCompare.base, "", uncommitted)
    if (sameCompare(next, reviewCompare)) return
    replaceTab(reviewTab(reviewCompare), reviewTab(next))
    void navigate({ to: "/view", search: { project, ...compareSearch(next) }, hash: currentFile ? reviewFragment(currentFile) : "", replace: true })
  }, [currentFile, navigate, project, replaceTab, reviewCompare])
  const shownScope = shownReview ? reviewScope(shownReview) : null
  const workingFiles = changes.result?.files
  const markedPaths = useMemo(() => shownScope && workingFiles ? uncommittedPaths(workingFiles) : undefined, [shownScope, workingFiles])
  const scope = shownScope === null ? undefined : {
    uncommitted: shownScope,
    count: workingFiles?.length ?? 0,
    truncated: changes.result?.truncated ?? false,
    onChange: changeReviewScope,
  }
  const selectReviewLines = useCallback((path: string, lines: Parameters<typeof reviewFragment>[1]) => {
    if (!reviewCompare) return
    void navigate({ to: "/view", search: { project, ...compareSearch(reviewCompare), ...stepSearch }, hash: reviewFragment(path, lines), replace: true })
  }, [navigate, project, reviewCompare, stepSearch])
  // A new thread clears the selection it was made from.
  const clearReviewLines = useCallback((path: string) => selectReviewLines(path, null), [selectReviewLines])
  const reviewFeedback = useReviewFeedback({
    project, compare: shownReview, version: feedbackVersion, viewOnly: page.viewOnly, showResolved: diffOptions.options.showResolved, navigate: navigateToHref,
    onChanged: rereadFeedback, onSubmitted: clearReviewLines, onShowOutdated: showOutdatedFeedback,
  })
  // A thread opens where it was written: its review, or Source.
  const openThread = useCallback((route: ThreadRoute) => {
    prepareDocumentNavigation()
    void navigate({ to: "/view", search: { ...route.search }, hash: route.hash })
  }, [navigate, prepareDocumentNavigation])
  // The Browser's comments join the checkout branch's feedback (decision
  // 0184): the Feedback view's when it shows that branch, else read on its
  // own.
  const branchListed = feedbackView.selectedId === ""
  const ownBranchSession = useFeedback({
    project, id: "", compare: null, version: feedbackVersion, enabled: tabFeatures.browser && !branchListed, onChanged: rereadFeedback,
  })
  const branchFeedback = (branchListed ? feedbackView.session : ownBranchSession).feedback
  const branchFeedbackId = branchFeedback?.id ?? ""
  const openPageThread = useCallback((thread: number) => {
    if (branchFeedbackId) openThread(screenRoute(project, branchFeedbackId, thread))
  }, [branchFeedbackId, openThread, project])
  const browserComments = useBrowserComments({
    project, browser: projectBrowser, feedback: branchFeedback, reread: rereadFeedback, openThread: openPageThread,
  })
  const hasReviewTabs = workspace.tabs.some((tab) => tab.kind === "review")
  // Closing the last review tab frees its workers and caches until the next one.
  useEffect(() => {
    if (!hasReviewTabs) releaseLoadedDiffResources()
  }, [hasReviewTabs])
  // Closing the last tab frees the Source highlight worker the same way.
  const hasTabs = workspace.tabs.length > 0
  useEffect(() => {
    if (!hasTabs) releaseHighlightResources()
  }, [hasTabs])
  // Branch tabs name the base once Source Control has read it; commit tabs
  // their subject once listed.
  const defaultBase = commits.branches.get("")?.result?.base || (sourceControlQuery.base ? "" : commits.result?.base) || ""
  const listed = commits.result?.commits
  const compareContext = useMemo((): CompareContext => ({
    base: defaultBase,
    subject: (hash) => listed?.find((commit) => commit.hash === hash)?.subject ?? "",
  }), [defaultBase, listed])
  const listedWalkthroughs = walkthroughs.list.result
  const browserNames = useMemo(() => browserTabNames(projectBrowser.pages), [projectBrowser.pages])
  const nameScreen = useCallback((id: string, number: number) => {
    for (const feedback of [listedThreads, screenThreads]) {
      if (feedback?.id !== id) continue
      const thread = feedback.threads.find((entry) => entry.number === number)
      if (thread && isVisualThread(thread)) return { place: visualPlace(thread.visual), title: threadTitle(thread) }
    }
    return null
  }, [listedThreads, screenThreads])
  const nameTab = useCallback((tab: WorkspaceTab) => tabName(tab, compareContext,
    (id) => listedWalkthroughs?.find((entry) => entry.id === id)?.title ?? "",
    (id) => browserNames.get(id) ?? browserTabName(""), nameScreen), [browserNames, compareContext, listedWalkthroughs, nameScreen])
  // The history entry on screen takes the name its tab shows.
  const historyKey = useRouterState({ select: (state) => entryKey(state.location) })
  useEffect(() => {
    if (isLoading || !routedTab) return
    const { label, title } = nameTab(routedTab)
    historyStore.name(historyKey, label, title)
  }, [historyKey, historyStore, isLoading, nameTab, routedTab])
  const gitStatus = useMemo(() => (changes.result?.files ?? []).map((file) => ({ path: file.path, status: file.status })), [changes.result])
  const { open: openWalkthrough } = walkthroughs
  const openWelcome = useCallback(() => {
    if (welcomeRoute) return
    prepareDocumentNavigation()
    void navigate({ to: "/view", search: tabSearch(project, welcomeTab()), hash: "" })
  }, [navigate, prepareDocumentNavigation, project, welcomeRoute])
  // openBrowser shows a Browser tab, the followed one by default; with focus
  // its address field takes the keyboard, once the tab has mounted.
  const { requestFocus: focusBrowser, openIn: openGuestPageIn } = projectBrowser
  const openBrowser = useCallback((focus: boolean, tab = followedBrowserTab) => {
    if (!tabFeatures.browser) return
    if (focus) focusBrowser()
    if (browserRoute === tab) return
    prepareDocumentNavigation()
    void navigate({ to: "/view", search: tabSearch(project, browserTab(tab)), hash: "" })
  }, [browserRoute, focusBrowser, followedBrowserTab, navigate, prepareDocumentNavigation, project, tabFeatures])
  // openNewBrowserTab opens another Browser tab (decision 0195), on url
  // when given, else with its address field taking the keyboard. Without a
  // page per tab, or with every tab open, the followed tab stands in.
  const openNewBrowserTab = useCallback((url: string | null) => {
    const tab = tabFeatures.browserTabs ? nextBrowserTab(openBrowserTabs) ?? followedBrowserTab : followedBrowserTab
    if (url) openGuestPageIn(tab, url)
    openBrowser(url === null, tab)
  }, [followedBrowserTab, openBrowser, openBrowserTabs, openGuestPageIn, tabFeatures])
  // Open Location asks for this project's address field, or for that of the
  // project whose page shows, switching to it first; New Tab opens one.
  useBrowserCommands(tabFeatures.browser, useMemo(() => ({
    locate(target: string | null, tab: number | null) {
      if (target === null || target === project) {
        openBrowser(true, tab ?? followedBrowserTab)
        return
      }
      focusBrowserLater(target)
      void navigate({ to: "/view", search: tabSearch(target, browserTab(tab ?? 1)), hash: "" })
    },
    newTab() {
      openNewBrowserTab(null)
    },
  }), [followedBrowserTab, navigate, openBrowser, openNewBrowserTab, project]))
  // openBrowserPage shows a page in the followed Browser tab and brings the
  // tab forward: the page shows only there.
  const openBrowserPage = useCallback((url: string) => {
    openGuestPageIn(followedBrowserTab, url)
    openBrowser(false, followedBrowserTab)
  }, [followedBrowserTab, openBrowser, openGuestPageIn])
  // choosePage answers a page chosen in the Browser view (decision 0195): a
  // new tab when asked, else the tab that shows it already, else the
  // followed tab.
  const { pages: browserPages } = projectBrowser
  const choosePage = useCallback((url: string, newTab: boolean) => {
    if (newTab) {
      openNewBrowserTab(url)
      return
    }
    const showing = browserPages.find((page) => page.id === followedBrowserTab && samePage(page.url, url))
      ?? browserPages.find((page) => samePage(page.url, url))
    if (showing) openBrowser(false, showing.id)
    else openBrowserPage(url)
  }, [browserPages, followedBrowserTab, openBrowser, openBrowserPage, openNewBrowserTab])
  // Choosing the Browser activity brings the tab forward too: its view
  // lists pages for that tab.
  const browserViewShown = sidebar.visibleView === "browser"
  const browserViewWasShown = useRef(browserViewShown)
  useEffect(() => {
    if (browserViewShown && !browserViewWasShown.current) openBrowser(false)
    browserViewWasShown.current = browserViewShown
  }, [browserViewShown, openBrowser])
  useLayoutEffect(() => {
    openWelcomeCommand.current = openWelcome
    openBrowserCommand.current = (focus) => openBrowser(focus)
    newBrowserTabCommand.current = () => openNewBrowserTab(null)
    // The palette command acts on the working-tree file in view; without one
    // it focuses the filter field.
    fileHistoryCommand.current = () => {
      if (activeDocument && !activeAt) {
        showFileHistory(activeDocument)
        return
      }
      focusHistory(!sidebar.mobile)
      revealSidebar("source-control")
    }
  })
  const selectTab = useCallback((tab: WorkspaceTab) => {
    if (tab.kind === "document") navigateToDocument(tab.path, tab.at)
    else if (tab.kind === "walkthrough") openWalkthrough(tab.id)
    else if (tab.kind === "welcome") openWelcome()
    else if (tab.kind === "browser") openBrowser(false, tab.id)
    else if (tab.kind === "screen") openThread(screenRoute(project, tab.feedback, tab.thread))
    else openReview(tab.compare, true)
  }, [navigateToDocument, openBrowser, openReview, openThread, openWalkthrough, openWelcome, project])

  const selectLines = useCallback((range: LineRange | null) => {
    if (!page.selected) return
    const search = page.at ? { project, path: page.selected, at: page.at } : { project, path: page.selected }
    void navigate({ to: "/view", search: { ...search, ...stepSearch }, hash: range ? lineAnchor(range) : "", replace: true })
  }, [navigate, page.at, page.selected, project, stepSearch])
  const lineSelection = useMemo(() => ({ path: page.selected, range: lineRange, onChange: selectLines }), [lineRange, page.selected, selectLines])
  const showSource = view.kind === "source" && !loadError && !page.error && !editingShown
  // Source comments on the working tree's text: never a snapshot, a review,
  // or a walkthrough or Welcome tab (decision 0120).
  const clearLines = useCallback(() => selectLines(null), [selectLines])
  const sourceComments = useSourceFeedback({
    project, path: page.selected, enabled: showSource && !page.at && !reviewCompare && !walkthroughRoute && !welcomeRoute && !browserRoute,
    version: feedbackVersion, viewOnly: page.viewOnly, showResolved: diffOptions.options.showResolved, navigate: navigateToHref, onChanged: rereadFeedback,
    onSubmitted: clearLines,
  })

  // The name last clicked in Source, per file, for F12 and the palette.
  const caret = useRef<NavigationCaret | null>(null)
  const openLocation = useCallback((location: NavigationLocation) => {
    caret.current = { path: location.path, target: { position: { line: location.line, column: location.column }, word: null, text: "" } }
    prepareDocumentNavigation()
    void navigate({ to: "/view", search: { project, path: location.path }, hash: lineAnchor({ start: location.line, end: location.line }) })
  }, [navigate, prepareDocumentNavigation, project])
  // A search match opens like a navigation location; focus stays in the
  // results unless the user asked to move to the document.
  const openSearchMatch = useCallback((path: string, match: SearchMatch, focusDocument: boolean) => {
    caret.current = { path, target: { position: { line: match.line, column: match.column }, word: null, text: "" } }
    if (focusDocument) prepareDocumentNavigation()
    void navigate({ to: "/view", search: { project, path }, hash: lineAnchor({ start: match.line, end: match.line }) })
  }, [navigate, prepareDocumentNavigation, project])
  // Quick Open finds every file in the tree; a line goes to the document on
  // screen when it has text (decision 0145).
  const lineTarget = searchPath && !reviewCompare && !editingShown && page.hasFile && !page.binary && !page.tooLarge
    && page.documentType?.previewKind !== "image" ? page.selected : ""
  const lineTargetAt = page.at
  const openQuickOpenFile = useCallback((path: string, line: number | null) => {
    navigateToDocument(path, "", line ? lineAnchor({ start: line, end: line }) : "")
  }, [navigateToDocument])
  const goToLine = useCallback((line: number) => {
    if (lineTarget) navigateToDocument(lineTarget, lineTargetAt, lineAnchor({ start: line, end: line }))
  }, [lineTarget, lineTargetAt, navigateToDocument])
  // Live updates reread what each change touches (decision 0050).
  // An edited file stays followed after it is deleted, so its buffer hears
  // when it returns.
  const liveDocument = routedPage && !routedPage.at && (routedPage.hasFile || editingShown) ? routedPage.selected : ""
  const searchShown = visibleSidebarView === "search"
  const leaveSearch = useCallback(() => main.current?.focus({ preventScroll: true }), [main])
  // gitVersion counts git state changes (HEAD may have moved); Source's
  // change markers reread with it.
  const [gitVersion, setGitVersion] = useState(0)
  const { refresh: refreshTree, scanAll: scanAllTree } = projectTree
  useEffect(() => { searchVisible.current = searchShown }, [searchShown])
  // Views that cover files say what the scan left unread (decision 0206);
  // gitignored folders never count.
  const unreadCount = projectTree.tree?.unreadCount ?? 0
  const unreadFolders = projectTree.tree?.unreadFolders
  const treeBudget = projectTree.tree?.budget ?? 0
  const unscanned = useMemo((): Unscanned | null => unreadCount > 0
    ? { count: unreadCount, folders: unreadFolders ?? [], budget: treeBudget, scanAll: scanAllTree }
    : null, [scanAllTree, treeBudget, unreadCount, unreadFolders])
  const applyLiveChange = useCallback((change: LiveChange) => {
    const targets = liveTargets(change, liveDocument)
    if (targets.page) reread()
    if (targets.tree) refreshTree()
    if (targets.changes) {
      refreshChanges()
      rereadFeedback()
    }
    if (targets.history) {
      refreshCommits()
      refreshStack()
      setGitVersion((version) => version + 1)
    }
    if (targets.search) searchCommands.current?.markStale(searchShown)
  }, [liveDocument, refreshChanges, refreshCommits, refreshStack, refreshTree, reread, rereadFeedback, searchShown])
  const liveStatus = useLiveUpdates(project, applyLiveChange, rereadFeedback)
  usePresence()
  const notificationStatus = useNotificationSync(project, settings)
  // Source marks the open file's uncommitted changes; a mark opens the
  // Uncommitted review at its first line (decision 0115).
  const changeMarkers = useChangeMarkers(project, page, changes.byPath.get(page.selected), gitVersion)
  const sourceChanges = useMemo((): SourceChanges | undefined => changeMarkers.length > 0 ? {
    markers: changeMarkers,
    onOpen(marker) {
      const line = markerLine(marker)
      openReview(workingCompare, true, page.selected, { start: line, side: "additions", end: line, endSide: "additions" })
    },
  } : undefined, [changeMarkers, openReview, page.selected])
  // Source shows the active line's blame; the palette opens its card
  // (decision 0139).
  const inlineBlame = useSourceBlame({
    project, page, enabled: settings.inlineBlame === "on" && showSource && documentMode === "source", gitVersion, openReview, showFileHistory,
  })
  useLayoutEffect(() => {
    lineBlameCommand.current = () => { inlineBlame.showCard() }
  })
  const hasLineSelection = showSource && lineRange !== null
  const selectableLineCount = useMemo(() => hasLineSelection ? splitSourceLines(page.source).length : 0, [hasLineSelection, page.source])
  const selectedLines = hasLineSelection ? clampLineRange(lineRange, selectableLineCount) : null

  const switchProject = useCallback((next: string) => {
    prepareDocumentNavigation()
    void navigate({ to: "/", search: { project: next }, hash: "" })
  }, [navigate, prepareDocumentNavigation])

  // leaveProject lands on the next served project once this one's root
  // stopped being served (decision 0146).
  const leaveProject = useCallback(() => switchProject(""), [switchProject])

  // Welcome's entries and the empty pane's actions run what they name.
  function runWelcomeAction(action: WelcomeAction) {
    switch (action) {
      case "open-project": chooseProject(); break
      case "open-folder": chooseFolder(); break
      case "find-file": openQuickOpen.current(); break
      case "show-commands": openCommands.current(); break
      case "find-in-files": openSearch.current(); break
      case "source-control": revealSidebar("source-control"); break
      case "walkthroughs": revealSidebar("walkthroughs"); break
      case "language-servers": openSettings.current("languageServers"); break
      case "color-theme": openColorTheme.current(); break
      case "font-size": openSettings.current("fontSize"); break
      case "review-uncommitted": openReview(workingCompare, true); break
      case "report-problem": reportProblem(); break
    }
  }
  function runEmptyAction(action: EmptyWorkspaceAction) {
    if (action === "find-file") openQuickOpen.current()
    else if (action === "review-uncommitted") openReview(workingCompare, true)
    else revealSidebar(sidebar.view)
  }
  const emptyInput: Omit<EmptyWorkspaceInput, "searchPattern" | "searchFiles"> = {
    view: sidebar.hidden ? "hidden" : sidebar.view,
    mobile: sidebar.mobile,
    changes: changes.result ? changes.result.files.length : null,
    repository: changes.result?.repository ?? true,
    walkthroughs: walkthroughs.list.result?.length ?? null,
    feedbackThreads: feedbackView.session.feedback?.threads.length ?? null,
    viewOnly: page.viewOnly,
  }

  function changeDocumentMode(mode: DocumentMode) {
    if (!page.hasFile || !page.selected || mode === documentMode) return
    if (mode === "format") requestFormat(page.selected, page.source, page.at)
    // Line numbers address the original source only.
    if (mode !== "source" && lineRange) selectLines(null)
    setDocumentMode(pageKey, mode)
    previewPreference.choose(mode)
    resetDocumentScroll(pageKey)
  }

  function closeTab(tab: WorkspaceTab) {
    closeTabs([tab])
  }

  useDesktopCloseTab(activeTab, workspace.tabs, closeTab)
  useDesktopOpenFolder(chooseFolder)

  // Closing tabs ends their buffers, asking first for unsaved changes.
  function closeTabs(tabs: readonly WorkspaceTab[]) {
    editing.close(tabs, () => closeTabsNow(tabs))
  }

  function closeTabsNow(tabs: readonly WorkspaceTab[]) {
    const closed = workspace.closeTabs(tabs, activeTab)
    if (!closed) return
    for (const tab of closed.tabs) if (tab.kind === "document") forgetDocumentScroll(documentKey(tab.path, tab.at))
    // Closing a Browser tab closes its page (decisions 0184, 0195).
    for (const tab of closed.tabs) if (tab.kind === "browser") projectBrowser.close(tab.id)
    if (!activeTab || !includesTab(closed.tabs, activeTab)) return
    if (closed.replacement) {
      selectTab(closed.replacement)
    } else {
      prepareDocumentNavigation()
      void navigate({ to: "/", search: { project }, hash: "" })
    }
  }

  // Leaving a walkthrough closes its own tab, or keeps the step's file or
  // review open without the narration.
  useLayoutEffect(() => {
    leaveWalkthrough.current = () => {
      if (walkthroughRoute) closeTabs([walkthroughTab(walkthroughRoute)])
      else void navigate({ to: "/view", search: (current) => ({ ...current, wt: undefined, step: undefined }), hash, replace: true })
    }
  })

  // The routed step's narration sits in one panel above the document, the
  // same place for every step; the code it explains keeps a marker under the
  // step's lines, which reads the step's drift for the panel (decision 0135).
  const stepWalkthrough = walkthroughs.routed ? walkthroughs.walkthrough : null
  const stepIndex = walkthroughs.position
  const narrationStep = stepWalkthrough && stepIndex !== null ? stepWalkthrough.steps[stepIndex] : undefined
  const narrationTarget = useMemo(() => narrationStep ? stepTarget(narrationStep) : null, [narrationStep])
  const narrationKey = stepWalkthrough && stepIndex !== null ? `${stepWalkthrough.id}#${stepIndex}` : ""
  const [markerCheck, setMarkerCheck] = useState<{ key: string; check: StepCheck } | null>(null)
  const reportCheck = useCallback((check: StepCheck) => setMarkerCheck({ key: narrationKey, check }), [narrationKey])
  const narrationCheck = markerCheck?.key === narrationKey ? markerCheck.check : uncheckedStep
  const narration = useNarrationCollapsed(sidebar.mobile)
  const mark = useCallback((check: StepCheck, lines: boolean) => stepIndex !== null
    ? <StepMarker index={stepIndex} check={check} lines={lines} onCheck={reportCheck} />
    : null, [reportCheck, stepIndex])
  const narrationPanel = stepWalkthrough && narrationStep && stepIndex !== null
    ? <NarrationPanel step={narrationStep} index={stepIndex} count={stepWalkthrough.steps.length} visited={walkthroughs.visited}
      check={narrationCheck} presenting={presenting} collapsed={narration.collapsed} onCollapsedChange={narration.change}
      canMove={walkthroughs.canMove} onMove={walkthroughs.move} onFinish={finishWalkthrough} onExit={closeWalkthrough}
      onStopPresenting={() => setPresentRequested(false)} onSteps={sidebar.mobile ? () => revealSidebar("walkthroughs") : undefined}
      prompt={(place) => stepPrompt({
        origin: shareableOrigin(window.location.origin),
        place,
        project,
        walkthroughId: stepWalkthrough.id,
        walkthroughTitle: stepWalkthrough.title,
        index: stepIndex,
        count: stepWalkthrough.steps.length,
        stepTitle: narrationStep.title,
        label: stepLabel(narrationStep, compareContext),
        href: (() => {
          const route = stepRoute(project, stepWalkthrough.id, stepIndex, narrationStep)
          // The link names the repository too, so it opens on a computer
          // that keeps it at another path (decision 0188).
          const repo = page.identity ? { repo: page.identity } : {}
          return router.buildLocation({ to: "/view", search: { ...route.search, ...repo }, hash: route.hash }).href
        })(),
      })}
      navigate={navigateToHref} />
    : null
  const sourceAnnotation = useMemo((): SourceAnnotation | undefined => narrationTarget?.kind === "file" && !reviewCompare
    && narrationTarget.path === page.selected && narrationTarget.at === page.at ? {
      line: narrationTarget.lines?.end ?? 0,
      focus: narrationTarget.lines,
      render: (lineAt) => {
        const lines = narrationTarget.lines
        return lines && lineAt ? mark(stepCheck(narrationTarget.expect, lineAt(lines.start)), true) : mark(uncheckedStep, false)
      },
    } : undefined, [mark, narrationTarget, page.at, page.selected, reviewCompare])
  const reviewAnnotation: ReviewAnnotation | undefined = narrationTarget?.kind === "diff" && reviewCompare
    && sameCompare(narrationTarget.compare, reviewCompare) ? {
      path: narrationTarget.path,
      side: narrationTarget.side,
      line: narrationTarget.lines?.end ?? 0,
      render: (lineAt) => {
        const lines = narrationTarget.lines
        if (!lineAt) return mark(missingStep, false)
        return lines ? mark(stepCheck(narrationTarget.expect, lineAt(lines.start)), true) : mark(uncheckedStep, false)
      },
    } : undefined
  // A diff step shows Unified unless the reader picks a style during this
  // walkthrough; the saved style is left alone (decision 0135).
  const [stepStyle, setStepStyle] = useState<{ walkthrough: string; style: DiffStyle } | null>(null)
  const diffStep = reviewAnnotation !== undefined && stepWalkthrough !== null
  const stepStyleOverride = stepWalkthrough && stepStyle?.walkthrough === stepWalkthrough.id ? stepStyle.style : null
  const shownDiffOptions = stepDiffOptions(diffOptions.options, stepStyleOverride, diffStep)
  const { change: changeDiffOptions } = diffOptions
  const changeShownDiffOptions = useCallback((update: Partial<DiffOptions>) => {
    const { style, ...rest } = update
    if (style && diffStep && stepWalkthrough) setStepStyle({ walkthrough: stepWalkthrough.id, style })
    else if (style) changeDiffOptions({ style })
    if (Object.keys(rest).length > 0) changeDiffOptions(rest)
  }, [changeDiffOptions, diffStep, stepWalkthrough])

  const documentTitle = activeTab ? nameTab(activeTab).title : ""
  const windowTitle = `${documentTitle ? `${documentTitle} · ` : ""}${desktopAppName()}`
  useEffect(() => {
    document.title = windowTitle
  }, [windowTitle])

  return (
    <ServerPlaceProvider>
    <ViewOnlyProvider viewOnly={page.viewOnly}>
    <NavigationProvider project={project} path={page.selected} textFile={page.hasFile && !page.binary && !page.at}
      languageServers={settings.languageServers} source={showSource && documentMode === "source"} supported={page.navigationSupported}
      mode={documentMode} isLoading={isLoading} caret={caret} openLocation={openLocation} registerCommand={registerNavigation}>
    <SearchProvider documentPane={main} openMatch={openSearchMatch} project={project} registerCommands={registerSearch} reveal={revealSearch}
      visible={searchShown}>
    <FindProvider scope={activeTab ? tabKey(activeTab) : ""} pane={main} registerCommands={registerFind}>
      <div className={`navigation-progress${isLoading ? " active" : ""}`} aria-hidden="true" />
      <div className="visually-hidden" role="status" aria-live="polite">
        {isLoading ? "Loading document…" : documentTitle ? `${documentTitle} loaded.` : ""}
      </div>
      <TitleBar title={windowTitle} />
      <div className="layout" data-sidebar={sidebar.hidden ? "hidden" : "visible"} data-presenting={presenting || undefined}>
        <Sidebar
          sidebar={sidebar}
          pendingChanges={changes.result?.files.length ?? 0}
          explorer={<FileTree
            gitStatus={gitStatus}
            tree={projectTree.tree}
            treeFailure={projectTree.failure}
            treeWaited={projectTree.waited}
            folders={projectTree.folders}
            onOpenFolder={projectTree.openFolder}
            onScanAll={scanAllTree}
            mobile={mobileSidebar}
            visible={visibleSidebarView === "explorer"}
            onDismiss={sidebar.dismiss}
            onNavigate={navigateToDocument}
            onFindFile={findFile}
            onOpenProjects={chooseProject}
            onOpenWorktrees={chooseWorktree}
            onReveal={revealExplorer}
            onShowHistory={showFileHistory}
            page={page}
            registerOpen={registerFiles}
          />}
          search={<SearchSidebarView mobile={mobileSidebar} onDismiss={sidebar.dismiss} onLeave={leaveSearch} unscanned={unscanned}
            visible={searchShown} />}
          unseenWalkthroughs={walkthroughs.unseen}
          openFeedbackThreads={feedbackView.openThreadCount}
          feedback={<FeedbackSidebarView project={project} branch={page.branch} view={feedbackView} mobile={mobileSidebar}
            visible={visibleSidebarView === "feedback"} onDismiss={sidebar.dismiss} onOpenThread={openThread} navigate={navigateToHref} />}
          browser={tabFeatures.browser ? <SidebarBody visible={visibleSidebarView === "browser"}>
            <BrowserView browser={projectBrowser} comments={browserComments} mobile={mobileSidebar} onDismiss={sidebar.dismiss}
              target={{ name: projectName(project), branch: branchFeedback?.branch ?? page.branch, folder: page.projectKind === "folder" }}
              onOpen={choosePage} onOpenThread={openPageThread} onLocate={() => openBrowser(true)} />
          </SidebarBody> : null}
          walkthroughs={<SidebarBody visible={walkthroughsShown}>
            <WalkthroughsView project={project} session={walkthroughs} context={compareContext} mobile={mobileSidebar}
              shown={walkthroughsShown} onPresent={present} onDismiss={sidebar.dismiss} />
          </SidebarBody>}
          sourceControl={<SourceControlSidebarView project={project} committing={committing} active={visibleSidebarView === "source-control"} changes={changes} commits={commits} stack={stack} refs={refs}
            working={workingData} workingPath={reviewCompare?.kind === "working" ? currentFile : ""}
            review={reviewCompare} allOnly={allOnly} mobile={sidebar.mobile}
            onDismiss={sidebar.dismiss} onOpenReview={openReview} />}
        />
        <SidebarResizer active={!sidebar.hidden && !sidebar.mobile && !presenting} />
        <section className="workspace" aria-label="Document workspace">
          <div className="workspace-toolbar">
            <IconButton className="workspace-toggle" size="bar" label="Open files"
              icon={<PanelLeftIcon aria-hidden="true" />} onClick={() => openFiles.current()} />
            <IconButton className="workspace-toggle project-toggle" size="bar" aria-haspopup="dialog"
              label={`Switch project (${page.repository || page.rootName || page.project || "none"})`}
              icon={<FolderGit2Icon aria-hidden="true" />} onClick={chooseProject} />
            <NavigationButtons log={historyLog} store={historyStore} project={project} />
            <TabBar
              active={activeTab}
              tabs={workspace.tabs}
              name={nameTab}
              project={project}
              onClose={closeTab}
              onCloseMany={closeTabs}
              onSelect={selectTab}
              preview={workspace.preview}
              onPin={workspace.pin}
              onShowHistory={showFileHistory}
              dirty={editing.dirty}
            />
            {reviewCompare ? (
              <DiffToolbar options={shownDiffOptions} narrow={diffNarrow} onChange={changeShownDiffOptions}
                hasChanges={reviewData?.list.kind === "ready" && reviewData.list.files.length > 0}
                anyExpanded={anyFileExpanded} onStepHunk={(direction) => stepHunk.current(direction)}
                onExpandAll={(expand) => setExpandRequest({ expand, id: (expandRequest?.id ?? 0) + 1 })}
                files={reviewRail ? <ReviewFilesButton mobile={sidebar.mobile} /> : undefined} />
            ) : editing.session ? (
              <EditToolbar session={editing.session} onSave={editing.save} onDone={editing.done} />
            ) : <>
              <DocumentModeToggle page={page} mode={documentMode} busyMode={formatPending ? "format" : undefined}
                onChange={changeDocumentMode} />
              {showImage && <ImageZoomControls viewer={image} />}
              {activeTab?.kind === "document" && !documentPending && !loadError && <EditButton availability={editing.availability} onEdit={editing.enter} />}
            </>}
            <FindButton />
          </div>
          {narrationPanel}
          <FindBar />
          <div className="workspace-body">
          <DocumentPane
            diff={shownReview ? <DeferredReview key={`${project}\n${compareKey(shownReview)}`} project={project} compare={shownReview}
              name={nameTab(reviewTab(shownReview))} data={reviewData} options={shownDiffOptions} narrow={diffNarrow}
              scrollRoot={main} selection={fragment} expandRequest={expandRequest} treeFiles={treeFiles}
              viewedState={viewed.state} onViewedChange={viewed.mark} onSelectLines={selectReviewLines}
              onStatus={setReviewStatus} onOpenFile={openReviewFile}
              onAllExpandedChange={setAnyFileExpanded} onRegisterHunkStep={registerHunkStep} annotation={reviewAnnotation}
              comments={reviewFeedback.comments}
              scope={scope} marked={markedPaths} committing={shownReview.kind === "working" ? committing : undefined}
              revealRequest={revealRequest} /> : undefined}
            diffShown={reviewCompare !== null}
            edit={editing.session ? <EditSurface editing={editing} language={page.highlightDisabled ? null : page.documentType?.language ?? null}
              label={`${page.documentType?.label ?? "File"} editor`} wordWrap={wordWrap === true} diffOptions={diffOptions.options}
              narrow={diffNarrow} /> : undefined}
            walkthrough={walkthroughRoute ? <WalkthroughTab detail={walkthroughs.detail} position={walkthroughs.position}
              context={compareContext} note={narrationTarget?.kind === "note"}
              visited={walkthroughs.visited} resume={walkthroughs.resume} finished={walkthroughs.finished}
              justFinished={walkthroughs.justFinished} nextUnread={walkthroughs.nextUnread} onGoTo={walkthroughs.goTo}
              onOpen={walkthroughs.open} onShowList={showWalkthroughList} onRetry={walkthroughs.retry} navigate={navigateToHref} /> : undefined}
            welcome={welcomeRoute ? <WelcomeTab project={project} roots={page.roots}
              facts={{
                repository: changes.result?.repository ?? true,
                branch: page.branch,
                changes: changes.result ? changes.result.files.length : null,
                walkthroughs: walkthroughs.list.result?.length ?? null,
                unseen: walkthroughs.unseen,
              }}
              onAction={runWelcomeAction} onOpenProject={switchProject}
              onStartupSetting={() => openSettings.current("showWelcome")} /> : undefined}
            browser={browserRoute ? <BrowserTab browser={projectBrowser} comments={browserComments} project={project} /> : undefined}
            screen={screenRouted ? <ScreenThreadTab project={project} feedbackId={screenRouted.feedback} number={screenRouted.thread}
              session={screenSession} navigate={navigateToHref} reviewPage={tabFeatures.browser ? openBrowserPage : null} onOpenThread={openThread}
              onPin={() => workspace.pin(screenTab(screenRouted.feedback, screenRouted.thread))}
              onClose={() => closeTab(screenTab(screenRouted.feedback, screenRouted.thread))} /> : undefined}
            empty={<WorkspaceEmptyState input={emptyInput} viewName={sidebarViewName(sidebar.view)}
              onAction={runEmptyAction} onWelcome={openWelcome} />}
            sourceAnnotation={sourceAnnotation}
            sourceBlame={inlineBlame.blame}
            sourceChanges={sourceChanges}
            sourceComments={sourceComments}
            hasData={hasData}
            image={image}
            isLoading={isLoading}
            documentPending={documentPending}
            lineSelection={lineSelection}
            loadError={loadError}
            main={main}
            navigate={navigateToHref}
            onChooseProject={chooseProject}
            onLeaveProject={leaveProject}
            page={page}
            retry={() => { void router.invalidate() }}
            view={view}
            wordWrap={wordWrap === true}
          />
          {shownRail && shownReview && !sidebar.mobile && (
            <ReviewRail visible={reviewCompare !== null} data={reviewData} marked={markedPaths} activePath={currentFile} viewed={railViewed} threads={reviewFeedback.counts}
              itemHeight={treeRowHeight(false, uiScale(settings))}
              onOpen={(path, focusDocument) => openReview(shownReview, focusDocument, path)} />
          )}
          <FindRuler pane={main} />
          </div>
          {reviewRail && reviewCompare && sidebar.mobile && (
            <ReviewSheet data={reviewData} marked={markedPaths} activePath={currentFile} viewed={railViewed} threads={reviewFeedback.counts}
              itemHeight={treeRowHeight(true, uiScale(settings))}
              onOpen={(path, focusDocument) => openReview(reviewCompare, focusDocument, path)} />
          )}
        </section>
      </div>
      <StatusBar isLoading={isLoading || formatSlow} error={loadError || (page.project ? page.error : "")} page={page} live={liveStatus}
        fileCount={projectTree.tree ? projectTree.tree.fileCount : null} unscanned={unscanned}
        diff={reviewCompare ? reviewStatusBar(reviewStatus, currentFile, reviewData) : undefined}
        detail={showImage && image.status === "ready" && image.width > 0
          ? `${image.width} × ${image.height} · ${image.percent}%`
          : undefined}
        lines={selectedLines}
        navigation={page.hasFile && !page.binary ? <NavigationStatus onOpenSetting={() => openSettings.current("languageServers")} /> : undefined}
        onSearch={() => openSearch.current()}
        onSettings={() => openSettings.current()}
        onReport={reportProblem}
        onHome={openWelcome} />
      <ProjectPicker project={project} registerOpen={registerProjects} onOpen={switchProject} />
      <SettingsDialog registerOpen={registerSettings} notificationStatus={notificationStatus} />
      <CommandPalette registerOpen={registerCommands} onRun={runCommand} onExitToFiles={showFilesFrom} wordWrap={wordWrap} />
      <QuickOpen files={treeFileList} unscanned={unscanned} log={historyLog} project={project} current={liveDocument} lineTarget={lineTarget}
        registerOpen={registerQuickOpen} beforeShow={sidebar.dismiss} onOpen={openQuickOpenFile} onGoToLine={goToLine}
        onCommands={showCommandsFrom} />
      <ColorThemePicker registerOpen={registerColorTheme} />
      <RecentLocations log={historyLog} project={project} registerOpen={registerRecent} onOpen={navigateToHref} />
      <ReportProblemDialog registerOpen={registerReport} />
      <ConfirmDialog request={editing.prompt?.request ?? null} onConfirm={() => editing.answerPrompt(true)} onCancel={() => editing.answerPrompt(false)} />
      <OverlayScrollbars />
    </FindProvider>
    </SearchProvider>
    </NavigationProvider>
    </ViewOnlyProvider>
    </ServerPlaceProvider>
  )
}
