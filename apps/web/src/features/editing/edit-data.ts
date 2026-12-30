import {
  isDiffResponse, isDocumentSaved, type BufferDiffRequest, type DiffResponse, type DocumentSaved, type PageData, type SaveDocument,
} from "@zero/contracts"

import { failureReason, postJSON, type RequestFailure } from "../../api/http.ts"
import { loadPage } from "../../api/page-data.ts"

// saveDocument writes a buffer while the file on disk is still base
// (decision 0196); an empty base recreates a deleted file. Failures reject
// with a RequestError whose failure edit-model's saveFailed reads.
export function saveDocument(request: SaveDocument): Promise<DocumentSaved> {
  return postJSON("/api/save", request, {}, isDocumentSaved, saveError)
}

function saveError(failure: RequestFailure): string {
  return `Couldn't save: ${failureReason(failure)}.`
}

// bufferDiff asks the server for the buffer's diff against the disk: the
// browser never diffs (decision 0083).
export function bufferDiff(request: BufferDiffRequest, signal: AbortSignal): Promise<DiffResponse> {
  return postJSON("/api/buffer-diff", request, { signal }, isDiffResponse, compareError)
}

function compareError(failure: RequestFailure): string {
  return failure.kind === "rejected" ? failure.error : `Couldn't compare with disk: ${failureReason(failure)}.`
}

// readDiskPage reads the file's working-tree page again, for its current
// revision and text; null when the read failed.
export async function readDiskPage(project: string, path: string, signal: AbortSignal): Promise<PageData | null> {
  const result = await loadPage({ pathname: "/view", project, selected: path, signal })
  return result.kind === "page" ? result.page : null
}
