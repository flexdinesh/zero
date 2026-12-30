# 0196: File editing

- Status: Accepted; `--host` beyond loopback made view only by [0218](0218-harden-access.md)
- Date: 2026-12-02

## Context

Zero promised that files are never written. Reviewing what an agent changed
often ends in a one-line fix, and leaving zero for an editor to make it breaks
the review. Zero is a server and a client: the page may run on another machine
than the files (`--remote`, `--tailscale`), in a desktop window, or against a
container (`zero attach`), so editing is a server capability the page asks
about, never a file-system call it makes. Agents edit the same files while a
person reads them.

## Decision

### Policy

- Editing is on by default. The server decides, per document, whether it can
  be saved and says why not: `PageData.editable`, `editBlocked`, and
  `revision` (the sha256 of the file's bytes). The page derives everything
  from them, as it does from `binary` or `tooLarge`.
- Reasons, first match wins: `snapshot` (read at a commit), `unauthenticated`,
  `readOnlyRoot`, `binary`, `tooLarge` (over 4 MiB, the highlight limit),
  `notUTF8` (the text would not round-trip through JSON), `mixedLineEndings`
  (CRLF and lone LF in one file), `readOnlyFileSystem`, `noPermission`.
  Writability is `access(W_OK)`: EROFS covers read-only containers, `:ro`
  mounts, and the like without naming them.
- `--read-only` opens a root read-only. The daemon keeps the flag per root in
  `roots.json` and takes it through `/_daemon/open`; opening a root again
  without the flag clears it. `zero browser --read-only` covers the process.
  `zero attach` has no `--read-only` yet: a saved sandbox connection would need
  to carry it.
- `zero browser --host` on an address other than loopback serves without
  authentication, so the whole process is read-only (`unauthenticated`).
  `--remote` (TLS and a token), `--tailscale`, the daemon's socket, loopback,
  and sandboxes edit.
- Every save checks the policy again; the page's flags are a hint.

### Saving

- `POST /api/save` (`SaveDocument`: project, path, base revision, content)
  writes an indexed working-tree path only while the file on disk still hashes
  to the base revision; otherwise `409` with `fileChanged`, or `fileDeleted`
  when the file is gone. An empty base revision recreates a deleted file whose
  folder still exists and whose path a scan would include. A refused policy is
  `403` `readOnly`. Writes keep the walkthrough guards (same origin, JSON) and
  take up to 9 MiB of JSON for 4 MiB of text. Saves of one path are serialized.
- `internal/files` writes atomically (a temp file in the same folder, fsync,
  the original mode, rename) when that is safe: a regular file with one link,
  owned by zero's user, in a writable folder. Otherwise it writes in place.
  A symlink's target is written; the link stays.
- `POST /api/buffer-diff` diffs the disk against unsaved text on the server
  (0083: the browser never diffs) and answers a `DiffResponse`.
- `pkg/client` gains `Save` and `BufferDiff`; the parity suite covers them.

### Edit mode

- Editing is an explicit mode. The Edit button sits beside the view toggle;
  without `editable` it is disabled with the reason. `e` enters Edit from
  Source, Format, or Preview. A read-only root shows a lock in the status bar.
- Edit swaps Source for the editor; comments, blame, change markers, code
  navigation, walkthrough zones, and letter shortcuts stay in read mode. Edit
  pins a preview tab. The toolbar has Save (Cmd/Ctrl+S) and Done; Done returns
  to Source and asks before discarding changes.
- The editor is CodeMirror 6 in a lazy chunk, so reading never loads it.
  Highlighting is the Source highlighter's output applied as decorations, so
  there is one highlighter and one theme. The editor keeps the file's line
  ending and converts pasted text to it.
- Unsaved buffers live in memory, keyed by project and path; a dirty tab shows
  a dot, and closing it, Done, or leaving the page asks first. Nothing is
  persisted.
- A change on disk reloads a clean buffer quietly. A dirty buffer, or a save
  refused with `fileChanged`, shows "Changed on disk" with Compare (the server's
  diff in the Pierre view), Keep mine (save over the disk's new revision), and
  Take theirs (reload). A deleted file offers Save to recreate and Discard. A
  save refused as read-only disables Edit and keeps the buffer.

## Consequences

- Zero writes files. The README and docs drop "read-only"; `--read-only`
  restores the guarantee for a root.
- Creating, renaming, and deleting files stay out of scope.
- An atomic save changes the file's inode; watchers and feedback anchors
  already follow content, not inodes.
- Highlighting re-runs over the whole file after typing pauses, which costs
  CPU near the 4 MiB limit.
