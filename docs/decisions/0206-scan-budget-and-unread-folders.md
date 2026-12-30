# 0206: Scan to a budget; show every folder, read the rest on demand

- Status: Accepted
- Date: 2026-12-06
- Supersedes: [0060](0060-scope-flags-removed.md)'s "every file within
  `--depth`" scope; [0194](0194-broad-folders.md)'s "Asked before scanning"
  (the Scan files prompt, `unscanned`, `scan=1`, and the `watched` lease of
  an unscanned broad folder)
- Extends: [0050](0050-live-updates.md), [0145](0145-quick-open-file-popup.md),
  [0192](0192-fast-first-paint.md), [0196](0196-file-editing.md)

## Context

A project's scan stopped at `--depth 5` and dropped what lay below. A folder
at the limit that held only folders (`platform/ingress-stack/services/caddy/src`)
came back empty and was pruned, so it vanished from the Explorer. Folders
with nothing in them were pruned at any depth. Files below the limit could
not be opened even by link, walkthrough, or feedback thread, because every
read required the scan's index. A depth limit is also the wrong measure: a
small repository is cut off at depth 5 while a shallow folder of build output
(181,806 entries of a gitignored `.dev` beside 1,558 tracked files here) is
read in full.

## Decision

### Scan

- A project's scan reads breadth-first, with no depth limit, until it has
  listed 50,000 entries (files and folders; `app.DefaultTreeBudget`). The
  folders it did not reach are listed **unread** (`TreeNode.unread`, no
  children). A folder is read whole, so a scan may list a little more.
- Gitignored folders are always listed unread until opened. Inside an
  opened gitignored folder everything reads; inside any other folder,
  gitignored folders stay unread.
- Folders that hold nothing stay in the tree. The Explorer hides nothing
  that is on disk outside `.git`, `node_modules`, and `vendor`.
- `--depth` remains, default unlimited (`-1`), as a cap: folders past it are
  listed unread, not dropped. The daemon status reports `-1`.
- A hidden `--tree-budget` sets the budget (tests and development).

### Reading more

- `GET /api/tree?project=&path=<folder>` reads one folder, breadth-first up
  to 2,000 entries inside it (`app.OpenFolderBudget`); deeper folders are
  unread again. It answers that folder's entries and the project's counts.
  The server keeps reading it in later scans while it runs (at most 256
  folders per project; the oldest opened goes first), reads it into a copy of
  a kept index instead of rescanning (0192), and relists what live updates
  watch (`watch.Hub.Relist`), so changes inside it arrive.
- `GET /api/tree?all=1` lifts the budget for the project while the server
  runs. Without it nothing changes: one client cannot undo another's.
  Gitignored folders still read only when opened.
- `TreeData` carries `unreadFolders` (unread folders gitignore keeps, in tree
  order, at most 500), `unreadCount`, `budget` (zero once lifted), `all`,
  and, for a folder read, `path`.
- Only folders that are not gitignored count as not scanned: content search
  never covers gitignored files, and counting them would leave a notice up in
  nearly every repository.

### Reads

- Any file below a root, outside `.git`, `node_modules`, and `vendor`, not
  through a symlink, opens whether or not a scan read its folder
  (`files.ResolveInRoot`): pages, raw images, Format, saves, walkthrough
  targets, feedback anchors, and code navigation, which asks gitignore for
  the file directly. `zero walkthrough publish --depth` stays, hidden, and
  does nothing.

### Broad folders

- A broad folder (0194) reads its top level only; every folder in it reads
  when opened, and Scan all reads everything below the configured depth. Its
  stream holds `open`. It is still never saved.

### Interface

- The Explorer shows unread folders as folders; opening one reads it
  ("…" with "Not scanned yet. Open to scan.", then "Scanning…", or
  "Couldn't scan"). Expand all never reads. A file selected inside unread
  folders (a link, a tab) reads them, nearest first, and shows in the tree;
  a failed read is not retried until the selection changes or the folder is
  opened again. Folders the user had open are
  read again after a reload (at most 32, four at a time). Scan all is
  remembered per project in this browser.
- Search, Quick Open, the filename filter, and the status bar say when
  folders are not scanned, with Scan all: "Search covers scanned folders
  only. N folders not scanned."; "Type to search N files · M folders not
  scanned"; "Filter covers scanned folders only."; "N files · M not
  scanned", whose popover explains the budget.

## Consequences

- No folder on disk is hidden. Typical repositories load whole; a gitignored
  build folder costs one row until opened, and is no longer watched.
- Quick Open no longer covers files inside gitignored folders until they are
  opened or Scan all runs; before, it covered them down to depth 5.
- Scan all on a very large project makes its tree and the search download
  (every non-ignored file's text, no total cap) as large as the project. A
  cap on the search download is left for a separate decision.
- Opened folders and a lifted budget last while the server runs; the
  browser reads remembered folders again after a restart. `roots.json`
  keeps neither.
- `/api/page` scans nothing, even for a working-tree document.
