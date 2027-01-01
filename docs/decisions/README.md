# Decision records

Short records of decisions that shape Zero. Each states the context, the
decision, and its consequences. Supersede a record with a new one instead of
rewriting history; update `Status` on the old record.

Zero was called serve-md, then servef, then srcz, and its desktop app was once
zero-desktop. Old records keep those names. Records before
[0221](0221-history-free-repository.md) also predate this repository's history,
so the changes and releases they mention are not in it.

## Start here

These explain most of today's architecture:

- [0080](0080-application-layer-contracts-and-transports.md): one application
  layer, generated contracts, thin transports
- [0061](0061-daemon-roots-and-leases.md): the daemon, its socket, and served
  folders
- [0050](0050-live-updates.md): live updates and who they follow
- [0094](0094-mygo-app-uses-web-views.md): the desktop app is the web app in the
  OS web view
- [0098](0098-remote-connections.md): serving to other machines
- [0083](0083-server-structured-diffs.md): the server computes diffs
- [0120](0120-review-feedback-threads.md): feedback threads between people and
  agents
- [0110](0110-compose-validation-runner.md): how tests and checks run

## All records

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-filename-glob-scope.md) | Filename globs define CLI scope | Superseded by 0060 |
| [0002](0002-explicit-presentation-registry.md) | Explicit registry decides presentation only | Chroma highlighting superseded by 0029 |
| [0003](0003-view-modes-and-on-demand-format.md) | Preview for Markdown/images; Format on demand | Partially superseded by 0010 |
| [0004](0004-binary-and-size-limits.md) | Binary detection and size limits | Accepted |
| [0005](0005-images-as-documents.md) | Images are browsable documents | Accepted |
| [0006](0006-explorer-filename-filter.md) | Explorer filename filter and tab icons | Accepted |
| [0007](0007-projects-and-project-picker.md) | Projects, repo discovery, and project picker | Partially superseded by 0009 and 0052; exclusions by 0060 |
| [0008](0008-line-links-and-copy-path.md) | Line links and copy path | Accepted |
| [0009](0009-multiple-roots-and-worktree-picker.md) | Multiple roots, whole repositories, and worktree picker | Partially superseded by 0012; exclusions by 0060 |
| [0010](0010-markdown-opens-in-source.md) | Markdown opens in Source | Accepted |
| [0011](0011-token-preserving-web-formatters.md) | Token-preserving HTML, CSS, and JavaScript formatters | Accepted |
| [0012](0012-repository-names-and-worktree-header.md) | Repository names and worktree header | Accepted |
| [0013](0013-ui-settings-and-base-font-size.md) | UI settings and base font size | Accepted; theme default superseded by 0037 |
| [0014](0014-command-palette.md) | Command palette | Accepted |
| [0015](0015-code-navigation.md) | Code navigation with tree-sitter | Superseded for navigation by 0018; ignore sources by 0023 |
| [0016](0016-navigation-memory.md) | Navigation memory | Superseded by 0018 |
| [0017](0017-language-servers.md) | Language servers for code navigation | Superseded by 0018 |
| [0018](0018-lsp-only-navigation.md) | LSP-only navigation and host-specific availability | Accepted; default and project-local lookup amended by 0218 |
| [0019](0019-workspace-settings-and-memory.md) | Settings navigation and project explorer memory | Accepted |
| [0020](0020-activity-bar-and-search-view.md) | Activity bar and VS Code-style Search view | Accepted |
| [0021](0021-built-frontend-on-release-tags-and-edge.md) | Built frontend on release tags and edge | Superseded by 0079 |
| [0022](0022-excalidraw-only-mermaid.md) | Excalidraw-only Mermaid; no feature flags | Superseded by 0025 |
| [0023](0023-git-ignore-sources.md) | Git ignore sources: global excludes and worktrees | `.git` file clause superseded by 0031; never running `git` by 0209, for writes |
| [0024](0024-source-control-view-and-working-tree-diffs.md) | Source Control view and working-tree diffs | Highlighting superseded by 0029; UI by 0035; no-polling refresh by 0050; browser diff parsing by 0083; never running `git` by 0209, for writes |
| [0025](0025-ondine-mermaid.md) | Ondine renders Mermaid as themed SVG | Accepted |
| [0026](0026-vocs-user-docs-site.md) | Vocs user docs site | Partially superseded by 0074 |
| [0027](0027-commit-history-in-source-control.md) | Commit history in Source Control | Extended by 0030; UI superseded by 0035; no-polling refresh by 0050 |
| [0028](0028-diff-line-links-and-copy.md) | Diff line links and copy | No-scroll consequence superseded by 0034; routes by 0035 |
| [0029](0029-highlights-syntax-highlighting.md) | Pierre Highlights for syntax highlighting | Accepted |
| [0030](0030-branch-and-range-diffs.md) | Branch and commit-range diffs | UI superseded by 0035; head branches by 0040 |
| [0031](0031-hide-git-entries.md) | Hide .git entries | Accepted |
| [0032](0032-browser-tests-before-push.md) | Browser tests run before push, not in CI | Accepted; check commands superseded by 0038 |
| [0033](0033-design-tokens-and-ui-primitives.md) | Design tokens and UI primitives | Accepted; radius tokens removed by 0102; selection fill revised by 0109 |
| [0034](0034-diff-anchor-reveal-and-hunk-navigation.md) | Diff anchor reveal and hunk navigation | Accepted; extended to review tabs by 0035; step unit and F7 scope superseded by 0124 |
| [0035](0035-compare-list-and-review-tab.md) | Compare list and review tab | Accepted; list and Files pane superseded by 0040; kept mounted by 0048; scroll anchor by 0111; change steps by 0124; base picker trigger by 0129 |
| [0036](0036-omarchy-themes.md) | Omarchy themes and the Color Theme quick pick | Accepted; built-in labels superseded by 0039 |
| [0037](0037-dark-default-theme.md) | Dark is the default theme | Accepted; labels superseded by 0039 |
| [0038](0038-mise-dev-tooling-and-env-ports.md) | mise owns dev tooling, tasks, and env-configured dev ports | Accepted |
| [0039](0039-srcz-theme-labels.md) | Source Zero Light, Source Zero Dark, and Auto theme labels | Accepted |
| [0040](0040-source-control-panes-and-review-files-rail.md) | Source Control panes, branch stacks, and the review Files rail | Accepted; commit-row branch chips superseded by 0042; deliberate commit diffs by 0112; pane header by 0123 |
| [0041](0041-white-canvas-srcz-light.md) | White canvas for Source Zero Light | Superseded by 0102; white document surface amended by 0043 |
| [0042](0042-expandable-commit-rows.md) | Expandable commit rows | Accepted; click and request-free details superseded by 0112 |
| [0043](0043-grey-document-surface-srcz-light.md) | Grey document surface for Source Zero Light | Accepted; Source Zero Light values amended by 0044; grey document surface superseded by 0046 |
| [0044](0044-srcz-light-state-contrast.md) | Source Zero Light state and boundary contrast | Accepted; field border and tint-only states amended by 0045; Source Zero Light values amended by 0046, superseded by 0102 |
| [0045](0045-selection-marks-and-field-edges.md) | Selection marks and 3:1 field edges | Accepted; activity rail bar removed by 0046; field edges amended by 0210 |
| [0046](0046-slate-greys-and-flat-tabs.md) | Slate greys for Source Zero Light, flat tabs and toolbar | Accepted; Source Zero Light values and activity tile superseded by 0102 |
| [0047](0047-walkthroughs.md) | Walkthroughs | Accepted; publishing without a server added by 0065; application layer by 0087; narration zone superseded by 0135; writes without authentication by 0218 |
| [0048](0048-kept-review-tab.md) | The last review tab stays mounted behind other tabs | Accepted |
| [0049](0049-copyable-agent-instructions.md) | Copyable agent instructions for walkthroughs | Accepted; CLI publish added by 0065; label revised by 0202 |
| [0050](0050-live-updates.md) | Live updates for the projects browsers show | Accepted; revised by 0066 |
| [0051](0051-branch-review-with-uncommitted.md) | Branch review with uncommitted changes | Accepted |
| [0052](0052-welcome-tab-and-contextual-empty-state.md) | Welcome tab and an empty pane that follows the sidebar view | Accepted |
| [0053](0053-files-rail-viewed-marks.md) | Viewed marks in the review Files rail | Accepted |
| [0054](0054-worktree-checks.md) | Queued worktree checks and critical browser coverage | Accepted; supersedes 0032/0038 check execution; check output superseded by 0057 |
| [0055](0055-scrollbars.md) | Thin, hover-revealed scrollbars with reserved gutters | Accepted; review gutter surface revised by 0102; gutters, hover-only thumb, and native bars superseded by 0140 |
| [0057](0057-quiet-check-runner.md) | Quiet check runner and targeted agent checks | Accepted |
| [0058](0058-local-dagger-validation.md) | Explicit local Dagger validation before PR work | Boundaries, certification, and PR wrappers superseded by 0059; engine ownership superseded by 0110 |
| [0059](0059-validation-execution-boundaries.md) | Test isolation and safe host checks before PR work | Accepted; groups revised by 0095; suites and inputs by 0096; execution by 0110 |
| [0060](0060-scope-flags-removed.md) | Scope flags removed; `srcz browser` alias | Accepted; bare `srcz` clause superseded by 0068; depth scope by 0206 |
| [0061](0061-daemon-roots-and-leases.md) | Daemon, runtime roots, and project leases | Accepted (leases via 0066; optional TCP listener via 0098); root removal and missing roots by 0146 |
| [0062](0062-desktop-app.md) | Desktop app | Electron shell superseded by 0095 |
| [0063](0063-cli-commands-and-url-scheme.md) | CLI commands and the `srcz://` URL scheme | Accepted (0065, 0068, 0071); revised by 0076 |
| [0064](0064-ssh-remotes.md) | SSH remotes | Superseded by 0095 |
| [0065](0065-walkthrough-publish-cli.md) | `srcz walkthrough publish` without a server | Accepted; revised by 0068, 0069; shared checks by 0087 |
| [0066](0066-lease-levels-and-desktop-events.md) | Lease levels, head events, and daemon control events | Accepted; announcements by 0087 |
| [0067](0067-desktop-shell-and-protocol-proxy.md) | Desktop shell and protocol proxy | Superseded by 0095; proxy rules kept by 0094 |
| [0068](0068-cli-opens-desktop-app-and-desktop-releases.md) | CLI opens the desktop app; desktop releases | Accepted; revised by 0069, 0072, 0073, 0076, 0079; packages superseded by 0092, then 0095 |
| [0069](0069-srcz-remote-and-ssh-links.md) | `srcz remote` and ssh links | Superseded by 0076 |
| [0070](0070-desktop-ssh-connections.md) | Desktop ssh connections | Superseded by 0095 |
| [0071](0071-cli-server-connections-and-pasted-urls.md) | CLI-server connections and pasted URLs | Superseded by 0095 |
| [0072](0072-os-integration.md) | OS integration: open folders from the OS, open at login | Superseded by 0095 |
| [0073](0073-install-scripts.md) | Install scripts | Accepted; revised by 0078 (paths), 0079 (edge scripts, Homebrew and `go install`), 0092 and 0095 (names, what the desktop script installs), 0101 (one script per channel, `--cli-only`) |
| [0074](0074-landing-page-and-cloudflare-pages.md) | Landing page and Cloudflare Pages | Accepted; revised by 0079 (install tabs); hosting superseded by 0103; landing structure revised by 0105 |
| [0075](0075-desktop-title-bar.md) | Desktop title band | Superseded by 0095 |
| [0076](0076-remote-servers-over-http.md) | Remote servers over http; ssh driven from the app | Superseded by 0095 (ssh, server windows) and 0098 (no-UI serving, links) |
| [0077](0077-desktop-shell-stays-on-electron.md) | Desktop shell stays on Electron | Superseded by 0095 |
| [0078](0078-apps-and-packages-layout.md) | `apps/` and `packages/` layout | Accepted; revised by 0080 |
| [0079](0079-releases-edge-prerelease-and-install-scripts.md) | Releases, the edge prerelease, and install scripts only | Accepted; revised by 0092 and 0095 (names, assets), 0093 (edge assets), 0101 (one script per channel), 0190 (dispatched patch releases); edge superseded by 0134 |
| [0080](0080-application-layer-contracts-and-transports.md) | Application layer, generated contracts, and transports | Accepted; source control stages by 0083; in-process package by 0084; navigation, metrics, image reads by 0085; walkthroughs by 0087 |
| [0081](0081-desktop-bridge-v2-native-features.md) | Desktop bridge v2: reveal, native context menus, recent folders, folder drop | Accepted; folder drop and recent folders superseded by 0095; `openFolder` by 0146 |
| [0082](0082-native-mygo-experiment.md) | Experimental native app on mygo | Superseded for the native UI by 0094 |
| [0083](0083-server-structured-diffs.md) | Server-side structured diffs and the source control domain | Accepted |
| [0084](0084-in-process-client-package.md) | In-process client transport in its own package | Accepted |
| [0085](0085-image-metrics-and-navigation-in-the-application-layer.md) | Image reads, metrics, and code navigation in the application layer | Accepted; walkthroughs by 0087 |
| [0086](0086-native-agent-tooling-and-ports.md) | Native agent tooling, parity loop, and ports | Superseded by 0094 |
| [0087](0087-walkthroughs-in-the-application-layer.md) | Walkthroughs in the application layer | Accepted |
| [0088](0088-native-highlights-and-ondine-via-wazero.md) | Native Highlights and Ondine via wazero | Superseded by 0094 |
| [0089](0089-native-diffs-viewer.md) | Native diffs viewer | Superseded by 0094 |
| [0090](0090-native-trees-and-pierre-icons.md) | Native trees widget and Pierre icons | Superseded by 0094 |
| [0091](0091-native-workspace-shell-and-memory.md) | Native workspace shell and memory | Superseded by 0094 |
| [0092](0092-electron-app-name.md) | The Electron app is named srcz-electron | Superseded by 0095 |
| [0093](0093-no-macos-intel-on-edge.md) | No macOS Intel on edge | Superseded by 0134 |
| [0094](0094-mygo-app-uses-web-views.md) | mygo app uses web views | Accepted; names and ssh superseded by 0095 |
| [0095](0095-desktop-app-is-mygo-electron-removed.md) | Desktop app is mygo in web views; Electron removed | Accepted; resource checks moved to extended by 0096; server connections return in 0098; notifications return in 0099; Electron and mygo cleanup dropped by 0100; desktop scripts removed by 0101 |
| [0096](0096-correctness-and-extended-validation.md) | Correctness checks and optional extended validation | Accepted; Dagger execution replaced by 0110 |
| [0098](0098-remote-connections.md) | Remote connections: `srcz --remote` and `srcz connect` | Accepted; bridge revised by 0099 |
| [0099](0099-desktop-notifications.md) | Desktop notifications | Accepted |
| [0100](0100-rename-to-srcz.md) | Rename to srcz (Source Zero) | Accepted |
| [0101](0101-install-script-installs-cli-and-desktop.md) | Install script installs the CLI and the desktop app | Accepted; edge script replaced by `install-dev.sh` in 0134; macOS install signing revised by 0199 |
| [0102](0102-sharp-slate-panes.md) | Sharp slate panes | Accepted; system mono stack superseded by 0130; review gutter hairline by 0140; Zero Light values by 0143; mono chrome labels by 0167; square corners, hairline panes, and active tab superseded by 0210 |
| [0103](0103-site-on-workers-static-assets.md) | Site on Workers Static Assets | Accepted |
| [0104](0104-source-zero-logo.md) | Source Zero logo | Accepted; mark geometry and macOS icon revised by 0108; wordmark face by 0130, restored by 0138 |
| [0105](0105-walkthrough-landing.md) | Walkthrough landing and framed docs | Accepted; landing structure superseded by 0106; docs frame superseded by 0142 |
| [0106](0106-feature-rows-landing.md) | Feature rows landing | Superseded by 0213 |
| [0107](0107-docs-redesign.md) | Docs redesign | Accepted; extends 0105; header, toggle placement, and outline superseded by 0142 |
| [0108](0108-wider-mark-and-macos-squircle-icon.md) | Wider mark and macOS squircle icon | Accepted; revises 0104 |
| [0109](0109-neutral-selection-fill.md) | Neutral selection fill | Accepted; revises 0033 |
| [0110](0110-compose-validation-runner.md) | Docker Compose validation runner | Accepted; supersedes Dagger execution in 0058, 0059, 0096 |
| [0111](0111-review-pane-single-scroll-anchor.md) | One scroll anchor for the review pane | Accepted; extends 0035 |
| [0112](0112-click-opens-commit-diff.md) | Click opens a commit's diff | Accepted; supersedes parts of 0040, 0042 |
| [0114](0114-commit-search-and-file-history.md) | Commit search and file history | Accepted; extends 0027, 0040, 0112; revises 0081; filter toggle superseded by 0129 |
| [0115](0115-source-change-markers.md) | Change markers in Source | Accepted; extends 0024, 0083 |
| [0116](0116-image-diffs.md) | Image diffs | Accepted; extends 0004, 0035, 0083 |
| [0117](0117-review-order-viewed-flow-and-view-options.md) | One review order, a quicker Viewed flow, and View options | Accepted; revises 0035, 0040, 0051 |
| [0118](0118-zero-name-and-collision-safe-installs.md) | Zero name and collision-safe installs | Accepted; supersedes 0100 naming; revises 0073, 0101, 0104 |
| [0119](0119-desktop-title-band-on-macos.md) | Themed desktop shell on macOS | Accepted; revises 0081, 0095; revised by 0185 |
| [0120](0120-review-feedback-threads.md) | Review feedback threads | Accepted; extends 0028, 0035, 0047, 0050, 0066, 0080, 0099; "without MCP" superseded by 0189; writes without authentication by 0218 |
| [0121](0121-final-tab-close-keeps-window.md) | Closing the final tab keeps the desktop window | Accepted; supersedes 0097 final-tab close |
| [0122](0122-type-roles-and-list-size.md) | Type roles and the list size | Accepted; revises 0033; file rows revised by 0130; row height revised by 0204 |
| [0123](0123-pane-headers-and-two-line-commit-rows.md) | Pane headers toggle across their width; two-line commit rows | Accepted; supersedes 0040 pane header, extends 0042, 0112; Commits and Branches action rows superseded by 0129; Uncommitted action row by 0130 |
| [0124](0124-change-steps.md) | Change steps land on changes, answer anywhere in the review, and show their place | Accepted; supersedes 0034 step unit and F7 scope, extends 0117 |
| [0125](0125-docker-image-and-foreground-remote.md) | Docker image and foreground remote | Accepted; extends 0061, 0079, 0098; `edge` image removed by 0134 |
| [0126](0126-tailscale-exposure.md) | Tailscale exposure | Accepted; extends 0098, 0125 |
| [0127](0127-sandbox-attach-and-stdio-transport.md) | `zero attach` to sandboxes, over a stdio transport | Accepted; extends 0080, 0098; development image revised by 0134 |
| [0128](0128-sandbox-connections-in-the-desktop-app.md) | Sandbox connections in the desktop app | Accepted; extends 0098, 0127 |
| [0129](0129-base-row-picker-inline-commit-filter-and-lanes.md) | Base row picker, inline commit filter, and stack lanes | Accepted; supersedes 0035 and 0123 base picker trigger, 0114 filter toggle; extends 0040, 0042, 0123; rails and chip borders superseded by 0130 |
| [0130](0130-ibm-plex-mono-quiet-scm-chrome-and-container-focus.md) | IBM Plex Mono, quieter Source Control chrome, and no container focus rings | Accepted; supersedes 0102 and 0104 mono faces, 0123 pane action row, 0129 rails and chip borders; revises 0122; Plex Mono face superseded by 0138; mono file names and chrome by 0167 |
| [0131](0131-back-forward-navigation.md) | Back and forward navigation | Accepted; amends 0056, 0097 |
| [0133](0133-sidebar-field-edges.md) | Sidebar field edges | Superseded by 0210 |
| [0134](0134-dev-installs-build-from-source.md) | Development installs build any branch or commit from source | Accepted; dev identity revised by 0199; supersedes 0079 edge, 0093; revises 0101, 0125, 0127 |
| [0135](0135-walkthrough-narration-panel-and-one-way-review-scroll.md) | Walkthrough narration panel and one-way review scroll | Accepted; supersedes 0047's narration zone and 0113's step bar; extends 0034, 0048, 0111; file in view superseded by 0137 |
| [0136](0136-installs-stop-the-running-daemon.md) | Installs stop the running daemon | Accepted; extends 0061, 0101, 0134 |
| [0137](0137-review-selection-is-the-chosen-file.md) | Review selection is the chosen file | Accepted; supersedes 0135's file in view and the scroll-following selection of 0035 and 0040; amends 0051, 0117 |
| [0138](0138-jetbrains-mono-and-tree-folder-icons.md) | JetBrains Mono, no ligatures, and folder icons in trees | Accepted; supersedes 0130's Plex Mono face; restores 0104's wordmark; amends 0102's tree; mono limited to code by 0167 |
| [0139](0139-inline-blame.md) | Inline blame on the active line | Accepted; extends 0008, 0083, 0112, 0114, 0115 |
| [0140](0140-overlay-scrollbars.md) | Overlay scrollbars | Accepted; supersedes 0055's gutters, hover-only thumb, and native bars, and 0102's review gutter hairline |
| [0141](0141-landing-scenes-and-feedback-row.md) | Landing scenes and the feedback row | Accepted for the scene kit; landing superseded by 0213 |
| [0142](0142-sidebar-led-docs.md) | Sidebar-led docs | Accepted; supersedes 0105's docs frame and 0107's header, toggle placement, and outline; docs home superseded by 0213 |
| [0143](0143-mist-zero-light.md) | Mist, a white Zero Light | Accepted; supersedes 0102's Zero Light values |
| [0144](0144-docs-home-feature-index.md) | Docs home feature index | Superseded by 0213 |
| [0145](0145-quick-open-file-popup.md) | Quick Open file popup | Accepted; amends 0006, 0014 |
| [0146](0146-in-app-open-folder-and-stop-serving.md) | In-app Open folder, unreadable folders, and Stop serving | Accepted; supersedes 0061's no root removal and kept missing roots, 0081's `openFolder` |
| [0147](0147-zero-update.md) | `zero update` and the update notice | Accepted; extends 0073, 0079, 0118, 0136; revises 0073 checksums |
| [0148](0148-remote-version-mismatch.md) | Client and server versions in remote workflows | Accepted; extends 0098, 0127, 0128 |
| [0150](0150-remote-connect-copy.md) | Copy the connect command on `--remote` | Accepted; extends 0098 |
| [0151](0151-desktop-app-named-zero.md) | Desktop app named Zero; process names | Accepted; supersedes 0095's and 0118's desktop names; revises 0101's PATH launcher |
| [0152](0152-persistent-logs-and-problem-reports.md) | Persistent logs and Report a Problem | Accepted; extends 0061, 0080, 0081, 0094 |
| [0153](0153-links-name-their-project.md) | Links name their project; a link without one asks | Accepted; only-project landing superseded by 0191; supersedes 0052's Landing and 0007's landing project; extends 0098, 0127; page revised by 0224 |
| [0154](0154-document-tabs-before-content-and-bounded-scroll-anchors.md) | Document tabs before content and bounded scroll anchors | Accepted; extends 0048, 0111 |
| [0155](0155-review-file-activation-expands-diffs.md) | Review file activation expands its diff | Accepted; amends 0137 |
| [0156](0156-feedback-badge-and-sidebar-width.md) | Open feedback badge and window-relative sidebar width | Accepted; amends 0120, 0102 |
| [0157](0157-resident-review-diffs.md) | Resident review diffs | Accepted; amends 0035, 0155; replaces 0034's instance patch |
| [0158](0158-preview-work-scheduling.md) | Preview fence and Mermaid work scheduling | Accepted; amends 0029, 0025 |
| [0159](0159-feedback-directory-mutations.md) | Serialize feedback directory mutations | Accepted; amends 0120 |
| [0160](0160-feature-ui-state-ownership.md) | Feature UI state ownership | Accepted; extends 0020, 0040, 0129 |
| [0161](0161-resize-preview-ownership.md) | Resize previews belong to their layout | Accepted; extends 0040, 0156, 0160 |
| [0162](0162-coherent-background-polls.md) | Coherent background polls and navigation ownership | Accepted; extends 0018, 0047, 0160 |
| [0163](0163-review-placement-uses-live-geometry.md) | Review placement uses live geometry | Accepted; extends 0034, 0135, 0140 |
| [0164](0164-readme-cover-recorded-from-a-scene.md) | README cover recorded from a Stageshow scene | Accepted; extends 0141 |
| [0166](0166-tree-names-truncate-at-the-end.md) | Tree names truncate at the end | Accepted; amends 0035 |
| [0167](0167-sans-file-names-and-chrome.md) | Sans file names and chrome | Accepted; supersedes parts of 0102, 0130; amends 0138, 0165; sizes revised by 0204 |
| [0168](0168-sidebar-and-picker-visibility.md) | Sidebar and picker visibility | Accepted; extends 0020, 0145, 0160, 0162 |
| [0169](0169-deferred-review-and-dialogs.md) | Deferred review and dialog assets | Accepted; extends 0048, 0157, 0168 |
| [0170](0170-window-sidebar-result-lists.md) | Window sidebar result lists | Accepted; extends 0020, 0040, 0168 |
| [0171](0171-review-remeasure-survives-cache-reads.md) | Review re-measure survives cache reads | Accepted; extends 0157, 0163 |
| [0172](0172-find-in-file.md) | Find in file | Accepted; extends 0020, 0029, 0035, 0140 |
| [0173](0173-document-word-wrap.md) | Document word wrap | Accepted; extends 0014, 0139; wrapped blame placement superseded by 0201 |
| [0174](0174-scoped-select-all.md) | Scoped Select All | Accepted; extends 0033, 0172 |
| [0175](0175-guest-browser-host-window.md) | Guest browser host window | Accepted; Window superseded by 0184; extends 0067, 0081, 0094, 0095 |
| [0176](0176-visual-feedback-targets.md) | Visual feedback targets | Accepted; UI superseded by 0184; extends 0120, 0156, 0159, 0175; sweep extended by 0179; "no MCP" superseded by 0189 |
| [0177](0177-ui-review-in-the-desktop-app.md) | UI review in the desktop app | Superseded by 0184 |
| [0178](0178-agent-facing-visual-thread-output.md) | Agent-facing visual thread output | Accepted; extends 0120, 0176 |
| [0179](0179-sweep-interrupted-uploads.md) | Sweep interrupted uploads | Accepted; extends 0176 |
| [0180](0180-hit-map-at-capture.md) | Hit map at capture | Superseded by 0184 |
| [0181](0181-project-browser-tab.md) | Project browser tab | Superseded by 0184 |
| [0182](0182-screen-tabs-for-visual-threads.md) | Screen tabs for visual threads | Accepted; extends 0113, 0120, 0176, 0177, 0178 |
| [0183](0183-visual-review-loop-verified.md) | The visual review loop, verified end to end | Accepted; extends 0175, 0176, 0177, 0178, 0180, 0181, 0182 |
| [0184](0184-browser-view-and-in-page-comments.md) | Browser view and in-page comments (experimental) | Accepted; supersedes 0177, 0180, 0181, 0175's window, 0176's UI; extends 0081, 0094, 0176, 0178, 0182 |
| [0185](0185-title-band-in-every-desktop-window.md) | Title band in every desktop window | Accepted; revises 0119; extends 0184 |
| [0186](0186-panel-surfaces.md) | Panel surfaces in desktop web views | Accepted; extends 0033, 0184 |
| [0187](0187-name-the-machine-agents-run-on.md) | Name the machine agents run on | Accepted; extends 0049, 0098, 0120, 0127, 0178 |
| [0188](0188-stable-project-identities.md) | Stable project identities | Accepted; extends 0012, 0053, 0081, 0098, 0120, 0153 |
| [0189](0189-stdio-mcp-server.md) | `zero mcp`, a stdio MCP server for agents | Accepted; supersedes 0120's and 0176's "no MCP"; extends 0047, 0065, 0080, 0087, 0118, 0127, 0187 |
| [0190](0190-dispatched-patch-releases.md) | Dispatched patch releases | Accepted; tag-push releases superseded by 0199; revises 0079 |
| [0191](0191-open-nothing-implicitly.md) | Open nothing implicitly: no default path, `/` always asks | Accepted; supersedes 0153's only-project landing and the default `.`; extends 0068, 0098, 0146 |
| [0192](0192-fast-first-paint.md) | Paint first, read the tree apart, keep followed scans | Accepted; extends 0050, 0080, 0191 |
| [0193](0193-load-in-parallel-paint-once.md) | Load in parallel, paint once when fast | Accepted; supersedes 0192's stream-gated tree and delayed Explorer skeleton; extends 0153, 0191 |
| [0194](0194-broad-folders.md) | Broad folders are not loaded by default | Accepted; extends 0066, 0146, 0191, 0192; "Asked before scanning" superseded by 0206 |
| [0195](0195-browser-tabs-and-page-history.md) | Browser tabs, page history, and https by default | Accepted; extends 0184 |
| [0197](0197-agent-reply-screenshots.md) | Agent reply screenshots | Accepted; supersedes 0176's U7; extends 0120, 0176, 0178, 0179, 0182, 0184, 0189 |
| [0198](0198-feedback-wait.md) | Agents wait for feedback | Accepted; supersedes 0187's deferred `wait`; extends 0120, 0189 |
| [0199](0199-zero-dev-and-release-installation.md) | Zero Dev and release installation | Accepted; revises 0101, 0134, 0190; extends 0118, 0147; launcher icon superseded by 0207 |
| [0200](0200-external-pages-in-visual-feedback.md) | External pages in visual feedback | Accepted; extends 0176, 0178, 0184, 0187 |
| [0201](0201-wrapped-blame-overlay.md) | Wrapped lines keep their blame on the line | Accepted; supersedes 0173's wrapped blame placement; extends 0139 |
| [0202](0202-one-vocabulary-for-agent-prompts.md) | One vocabulary for agent prompts | Accepted; revises 0049; extends 0052, 0120, 0187 |
| [0203](0203-teach-agent-prompts.md) | Teach agent prompts to new users | Accepted; supersedes 0202's empty-state shape; extends 0052, 0184, 0187 |
| [0204](0204-reading-sizes-and-borderless-edge-to-edge-rows.md) | Reading sizes and borderless edge-to-edge rows | Accepted; revises 0122, 0165, 0167; supersedes 0222's trailing paint inset and range outline, the row selection mark of 0109; extends 0140, 0149; code size revised by 0224 |
| [0205](0205-launch-link-is-the-first-window.md) | A launch link is the first window | Accepted; extends 0098, 0128, 0152 |
| [0206](0206-scan-budget-and-unread-folders.md) | Scan to a budget; show every folder, read the rest on demand | Accepted; supersedes 0060's depth scope and 0194's Scan files prompt; extends 0050, 0145, 0192, 0196 |
| [0207](0207-zero-dev-amber-icon.md) | Zero Dev icon is amber with a DEV band | Superseded by 0225 |
| [0208](0208-guide-demos.md) | Task demos and consolidated guides | Accepted, extends 0141, 0142, 0144 and 0164; guide list superseded by 0213 |
| [0209](0209-stage-and-commit.md) | Stage and commit | Accepted; extends 0024, 0040, 0117, 0196; supersedes 0023 and 0024 on never running git, for writes |
| [0210](0210-floating-page-and-cards.md) | Floating page and cards | Accepted; supersedes 0102's square corners and hairline panes, 0056's tab fill, 0133; amends 0045, 0119, 0135, 0172, 0185, 0209; scenes consequence superseded by 0224 |
| [0211](0211-scrollbar-corner-clearance-and-source-padding.md) | Scrollbar corner clearance, Source padding, and level cards | Accepted; amends 0140, 0210 |
| [0212](0212-validation-on-the-hosts-architecture.md) | Validation runs on the host's architecture | Accepted; amends 0110 |
| [0213](0213-lean-readme-docs-and-landing.md) | Lean README, docs, and landing | Accepted; supersedes 0106, 0144, 0141's landing, 0142's docs home, and square corners on the site; speed section superseded by 0214; install redirect superseded by 0215; screenshot edge amended by 0216 |
| [0214](0214-zero-bench-and-the-speed-section.md) | `zero bench` and the landing's speed section | Accepted; supersedes 0213's speed section; extends 0191 |
| [0215](0215-install-from-the-repository.md) | Install from the repository | Accepted; supersedes 0213's install script redirect |
| [0216](0216-lift-the-app-screenshot.md) | Lift the app screenshot off the page | Accepted; amends 0213 |
| [0217](0217-install-command-on-one-line.md) | The install command stays on one line | Accepted; amends 0213 and 0215 |
| [0218](0218-harden-access.md) | Trust before language servers, and view only without authentication | Accepted; amends 0018, 0047, 0061, 0120, 0184, 0196 |
| [0219](0219-third-party-notices.md) | Third-party notices in every artifact | Accepted |
| [0220](0220-release-hardening.md) | Release hardening | Accepted; extends 0098 and 0199 |
| [0221](0221-history-free-repository.md) | A repository without the old history | Accepted; extends 0110 |
| [0222](0222-row-state-paint-clears-scrollbar-lane.md) | Row state paint clears the scrollbar lane | Partially superseded by 0204; renumbered from 0154 |
| [0223](0223-steady-fonts-and-clean-site-urls.md) | Steady fonts and clean URLs on the site | Accepted; amends 0103 and 0142 |
| [0224](0224-launcher-settings-switches-and-scene-look.md) | A project launcher, settings rows with switches, and scenes in the app's look | Accepted; revises 0153, 0165, 0204; extends 0033, 0164, 0208, 0210 |
| [0225](0225-one-icon-set-and-lime-zero-dev.md) | One icon set for every platform, and a lime Zero Dev | Accepted; supersedes 0207; revises 0104 and 0108 |
