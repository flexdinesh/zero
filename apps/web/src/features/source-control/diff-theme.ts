import { registerCustomTheme } from "@pierre/diffs"

import { SYNTAX_THEME } from "../../highlighting/syntax-theme.ts"

// zero's diff theme is its Highlights theme, so diffs color tokens as
// Source does and follow the active theme. The variables cross Pierre's
// shadow root by inheritance.
export const DIFF_THEME = SYNTAX_THEME.name

registerCustomTheme(DIFF_THEME, () => Promise.resolve(SYNTAX_THEME), "zed")

// Browser surfaces inside Pierre's shadow root follow zero tokens: square
// corners over Pierre's own radii (decision 0102), the selection, and wide
// code's square, inset scrollbar thumb (decision 0055). Wide code keeps this
// native bar, not the overlay: hiding it changes Pierre's row layout in
// WebKit, and reveals then miss their lines (decision 0140). Find in file's
// matches paint here too (decision 0172).
export const DIFF_CSS = `*, ::before, ::after { border-radius: 0 !important; }
::selection { color: var(--color-text-primary); background: var(--color-accent-subtle); }
::highlight(zero-find-match) { background-color: var(--color-find-match); }
::highlight(zero-find-current) { color: var(--color-text-primary); background-color: var(--color-find-current); }
[data-code]::-webkit-scrollbar-thumb { border: 2px solid transparent; }
:is([data-diff], [data-file]):hover [data-code]::-webkit-scrollbar-thumb { background-color: var(--color-scrollbar-thumb); }
@supports not selector(::-webkit-scrollbar) { [data-code] { scrollbar-color: var(--color-scrollbar-thumb) transparent; } }`
