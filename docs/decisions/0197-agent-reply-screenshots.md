# 0197: Agent reply screenshots

- Status: Accepted
- Date: 2026-12-04
- Supersedes in part: [0176](0176-visual-feedback-targets.md) (**U7**: "no
  screenshots on replies in v1")
- Extends: [0120](0120-review-feedback-threads.md), [0176](0176-visual-feedback-targets.md),
  [0178](0178-agent-facing-visual-thread-output.md), [0179](0179-sweep-interrupted-uploads.md),
  [0182](0182-screen-tabs-for-visual-threads.md), [0184](0184-browser-view-and-in-page-comments.md),
  [0189](0189-stdio-mcp-server.md)

## Context

When an agent resolves a screenshot thread, its reply is text. To check the
fix the reviewer reloads the page, finds the spot again, and compares it from
memory with the screenshot in the screen tab. The agent usually has the
evidence already: it rendered the page to check its own change.

## Decision

### Model

- A message may carry one image: `Message.image` in the store (the
  attachment's metadata, as a visual target's), `FeedbackMessage.image`
  (`FeedbackImage {attachment, available}`) on the wire. Absent means none;
  older feedback needs no migration.
- `FeedbackMessageDraft.attachment` names an upload staged for the
  project's repository (`POST /api/feedback-attachments`), as
  `visual.attachment` does. The message takes it inside the feedback's
  `Update`, through the same `adopt` as a visual thread: a stale or taken
  upload is a problem at `attachment`.
- The pipeline is 0176's, unchanged: PNG only, chunk checks and metadata
  stripping, staging, the 8 MiB upload, 64 attachments and 256 MiB per
  feedback, 1 GiB per repository, and 0179's sweep. A message's image counts
  as its thread's: a resolved or won't-fix thread's images (screenshot and
  replies) may be dropped for the budget, least recently updated first; an
  open thread's never are. Deleting a thread deletes all its images.
- Every transport accepts `attachment`, including HTTP: the author is the
  client's word over HTTP anyway, so an author check would guard nothing.
  The web app offers no way to attach one; user images on replies are out of
  scope.

### Agents

- CLI: `zero feedback reply <id> <thread> -m TEXT --attach after.png
  [--resolve]` reads the file (refusing one past 8 MiB before reading it),
  uploads it through the application layer, and posts the reply. A file that
  is not a PNG fails naming the fix ("zero stores PNG only, so save the
  screenshot as PNG"); nothing is posted. It prints `replied to thread 5
  (resolved) with image at-… (468×144)`.
- MCP: `feedback_reply` takes `attach`, an absolute path on the machine that
  serves the project, where `zero mcp` runs (0187, 0189). No base64 input:
  the agent's file is already on that machine.
- `show` Markdown (and the web's Copy as Markdown, one text) prints after the
  message body `Image: zero feedback attachment <id> <at> [-o image.png]`
  (MCP: a `feedback_attachment` call), or `Image: not stored (dropped for the
  storage budget, or its file is missing)` as 0178 words it. `--json` fills
  `image.attachment.path`.
- `zero feedback attachment` and `feedback_attachment` find a reply's image
  by the feedback ID alone. It has no region, so `--crop` and `crop` fail
  naming why.
- The skill tells agents to capture the same region again after a UI fix and
  attach it, and never to attach an image they did not render.

### UI

- In a screenshot thread, a message's image reads as **Before** and
  **After**: the thread's region plus Copy crop's 24 px, cut from the stored
  screenshot with CSS (no decoding), beside the reply's image. Each cell
  grows with its aspect so both frames share one height; frames sit on
  canvas in a hairline, as screenshots do. A screenshot that is gone shows a
  placeholder of the region's shape, "Before · not stored".
- In the screen tab, either side puts its image on the stage; the stage bar
  gains **Screenshot | Reply N** when a reply has a stored image. A reply's
  image shows without the mark, at the thread's device scale factor for
  Actual size (the agent captured the same page), and Copy crop applies to
  the screenshot only. The side on the stage takes the accent hairline and
  a primary label.
- In a code thread the image shows alone under the reply, at most its own
  pixel size, the column's width, and 18 rem tall.
- An image that is gone reads "The image isn't stored: it was dropped for
  the storage budget, or its file is missing." Without an image nothing
  changes. Feedback view rows are unchanged: the reply's activity and new
  dot already flag it, and one click opens the screen tab.

## Considered

- **Stage-only compare** (a Before/After toggle on the stage). Strongest
  in-place flip, but it hides one image at a time and sizes rarely match.
- **The image alone in the conversation**, with the stage as Before. The
  quietest, but the two sit far apart when the tab stacks.
- **A split row thumbnail** in the Feedback view. More noise in a list that
  already signals the reply.

## Consequences

- Reviewing a UI fix is one look at the thread: the region as reported
  beside the region as fixed.
- `--resolve` with `--attach` makes the new image droppable at once under
  budget pressure, like the thread's own screenshot.
- A pre-0197 binary that rewrites a feedback drops `image`; the next sweep
  removes the unreferenced file. As with 0176's **U10**, skew needs two
  installs.
