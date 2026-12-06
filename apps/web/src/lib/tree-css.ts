// treeCSS is the Pierre tree styling every tree shares: square corners over
// Pierre's own radii (decision 0102), 12px chevrons, selection as a fill alone
// and the focus outline only for keyboard focus (decision 0204), no native
// scrollbar for fine pointers, which get the overlay (decision 0140), else
// the square, inset thumb (decision 0055), and the folder icon beside
// the chevron, muted in every state so row fills carry state, and pulled in
// to sit over its children's icons, one indent level in (decision 0138).
// Names, compact folder chains included, read whole and truncate once at the
// end (decision 0166). Names take the file-name features, which the tree's
// own font resets (decision 0167). Tokens inherit into the tree's shadow root.
export const treeCSS = `*, ::before, ::after, ::-webkit-scrollbar-thumb { border-radius: 0 !important; }
[data-icon-name="file-tree-icon-chevron"] { width: 12px; height: 12px; }
[data-item-section="content"] { white-space: nowrap; font-feature-settings: var(--font-file-features); }
[data-item-flattened-subitems] { display: inline; }
[data-item-section="folder-icon"] { display: flex; flex: none; align-items: center; justify-content: center; width: var(--trees-icon-width); margin-inline-start: calc(var(--trees-level-gap) - var(--trees-icon-width) / 2 - 0.5px); color: var(--color-text-muted); }
[data-item-focused="true"]:not(:focus-visible)::before { outline-color: transparent !important; }
[data-file-tree-virtualized-scroll="true"]::-webkit-scrollbar-thumb { border: 2px solid transparent; }
@media (pointer: fine) {
  :is([data-file-tree-virtualized-scroll="true"], [data-file-tree-scrollbar-measure="true"]) { scrollbar-width: none; }
  :is([data-file-tree-virtualized-scroll="true"], [data-file-tree-scrollbar-measure="true"])::-webkit-scrollbar { display: none; }
}`
