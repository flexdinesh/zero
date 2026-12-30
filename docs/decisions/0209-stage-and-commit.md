# 0209: Stage and commit

- Status: Accepted
- Date: 2026-12-19
- Extends: 0024, 0040, 0117, 0196
- Supersedes: the "never runs the git binary" rule of 0023 and 0024, for
  writes only; the Pierre tree in Uncommitted's tree view (0040)

## Context

A review in zero ends with a commit, and that meant leaving it for a terminal
or an editor. VS Code and Zed both stage and commit beside the change list.
Zero reads git with go-git and never ran `git`. go-git commits without hooks,
filters (LFS, line endings), reflog entries, or the user's signing setup, so a
commit it made would differ from the one the user's git makes.

## Decision

### Writes go through git

- Reads stay in `internal/git`, on go-git. Writes run the `git` binary found on
  the server's machine, 2.26 or later, from `internal/gitwrite`: `add`,
  `reset`, `commit`, `update-ref`, and `var` for the author. Hooks, signing,
  filters, and the reflog behave as in a terminal.
- Paths go to git literally and NUL-separated on stdin. Git runs in its own
  session with no terminal, editor, or prompt. A message is committed as
  written: lines starting with `#` stay.
- A daemon keeps the environment of whatever started it, a desktop launcher
  included. The daemon and `zero serve-stdio` run git with the login shell's
  environment, so hooks find their tools and signing its agent.

### Policy

- Committing is on wherever editing is (0196): loopback, the daemon,
  `--remote`, `--tailscale`, and sandboxes. `--read-only` and an
  unauthenticated `--host` refuse it on every request.
- A commit runs the repository's hooks as the user who runs zero. Together
  with editing, which can write a hook, whoever may connect can run commands
  on that machine. `--remote` needs its token and `--tailscale` the tailnet's
  rules; both already grant file writes. The docs say so and name
  `--read-only`.
- `CommitState.blocked` says why a checkout takes no commit: no repository,
  unauthenticated, read-only, no git, old git, no author, conflicts, or a
  merge, rebase, cherry-pick, or revert under way. Only a missing author
  still lets files be staged.

### Staging and committing

- The checkboxes are git's index, shared with the terminal and other tools.
  `ChangedFile.stage` is `none`, `partial`, or `all`; `partial` means the file
  changed after it was staged. Files are staged whole. `stagedOnly` lists what
  the index holds and the working tree no longer shows.
- `POST /api/stage` takes paths of the change list, or all of it, and answers
  the new list. A rename is both its paths.
- `POST /api/commit` commits only what is staged. It names the HEAD and the
  `stagedRevision` the user saw and is refused with `409 stagedChanged` when
  either moved, so a commit never takes an agent's later staging unseen.
- Hooks may outlast a request. The commit outlives it: after 3 s the answer
  says `running`, `GET /api/commit` follows it, and `DELETE /api/commit` stops
  git and its hooks. The last 64 KiB of output are kept as plain text.
- Amend may change the message alone. Sign-off is remembered per project.
- `POST /api/undo-commit` moves the branch back from zero's own last commit
  while it is HEAD and on no remote-tracking branch. It compares and swaps the
  ref and leaves the index and files alone.

### Interface

- Every Uncommitted row and every file header of the Uncommitted review has a
  checkbox. `s` toggles the current file in both; Space still opens and `v`
  still marks Viewed, which stays separate from staging.
- A row stays one `option` or `treeitem`; its checkbox is a sibling, since
  neither role may hold a control. Pierre's tree cannot hold one, so the tree
  view is now `ListRow`s, and folders stage what is below them. The review's
  Files rail keeps the Pierre tree.
- The composer sits under the list. The button says what it takes ("Commit 4
  Files") and is disabled until there is a message and something staged; Stage
  All sits beside it while nothing is, and always in the pane's header.
- Drafts persist per project in this browser (`zero-commit-drafts`).

## Consequences

- Committing needs git installed where the folder is served. Reading never
  does.
- The review compares HEAD with the working tree, so it does not show which
  lines of a partly staged file are staged.
- Staging hunks, pushing, discarding changes, and resolving conflicts stay out
  of scope.
