# Zero

<!-- impeccable:product-schema 1 -->

## Platform

web

## Product Purpose

Browse and search any local file in a directory through a Go CLI and embedded React UI: Markdown and images preview, JSON and YAML format on demand, and other text opens as highlighted source and can be edited in place (decision 0196). Changes can be staged and committed from Source Control (decision 0209).

## Capabilities and Constraints

- One self-contained Go binary; JavaScript tooling is build-time only.
- Runtime fonts, icons, diagrams, and other assets are bundled locally.
- Project switching: discovered git repositories and worktrees, or any folder under the served root, loaded fresh on each switch.
- File browsing, Markdown/image preview, on-demand formatting, highlighted source, document tabs, deep links, and browser history.
- Every file in a project is served; `.git`, `node_modules`, and `vendor` directories are always skipped. The tree scans to a 50,000-entry budget and shows the folders it did not reach (and gitignored ones) unread, scanned when opened or by Scan all (decision 0206). The explorer filename filter limits visibility only. File types decide presentation, not availability.
- Separate file/path search and document-content search.
- File-tree selection follows editor conventions rather than native browser links.
- Desktop and mobile web; theme and UI settings (font size) persist locally.

## Brand Commitments

The app name is Zero (command: `zero`). The interface follows VS Code conventions. Its visual language is a floating page: the document and Source Control's sections are rounded cards on one slate ground, with sans chrome labels and file names and mono code (decision 0210). The logo is a Z inside a zero: the z of `zero` and the zero of Zero share one diagonal (decision 0104).
