import { FileDiff, type FileDiffOptions } from "@pierre/diffs/react"
import { useMemo } from "react"

import type { DiffResponse } from "@zero/contracts"

import { Notice } from "../../components/ui/notice.tsx"
import { useTheme } from "../../settings/ThemeProvider.tsx"
import { diffContent } from "../source-control/diff-content.ts"
import { fileDiffMetadata } from "../source-control/diff-metadata.ts"
import { effectiveDiffStyle, type DiffOptions, type InlineChanges } from "../source-control/diff-options.ts"
import { DIFF_CSS, DIFF_THEME } from "../source-control/diff-theme.ts"

// BufferCompare shows the server's diff of the disk against the unsaved
// buffer (decision 0196) with Source Control's Pierre rendering, in its own
// chunk. The browser never diffs (decision 0083).

const theme = { light: DIFF_THEME, dark: DIFF_THEME }

function lineDiffType(inline: InlineChanges) {
  return inline === "word" ? "word-alt" : inline
}

interface BufferCompareProps {
  diff: DiffResponse
  options: DiffOptions
  narrow: boolean
}

export function BufferCompare({ diff, options, narrow }: BufferCompareProps) {
  const { resolvedTheme } = useTheme()
  const content = useMemo(() => diffContent(diff), [diff])
  const fileDiff = useMemo(() => content.kind === "text" && diff.lineDiff && diff.lineDiff.hunks.length > 0
    ? fileDiffMetadata(content.oldFile, content.newFile, diff.lineDiff)
    : null, [content, diff.lineDiff])
  const style = effectiveDiffStyle(options, narrow)
  const diffOptions = useMemo((): FileDiffOptions<undefined, undefined> => ({
    theme,
    themeType: resolvedTheme,
    preferredHighlighter: "highlights",
    diffStyle: style,
    overflow: options.wrap ? "wrap" : "scroll",
    lineDiffType: lineDiffType(options.inline),
    expandUnchanged: options.expandUnchanged,
    disableFileHeader: true,
    unsafeCSS: DIFF_CSS,
  }), [options.expandUnchanged, options.inline, options.wrap, resolvedTheme, style])
  if (content.kind !== "text" || !diff.lineDiff) {
    return <Notice tone="warning" layout="bar" role="note">This file is too large to compare.</Notice>
  }
  if (!fileDiff) return <Notice layout="bar" role="note">The buffer matches the file on disk.</Notice>
  return <FileDiff className="diff-view buffer-compare-diff" fileDiff={fileDiff} options={diffOptions} disableWorkerPool />
}
