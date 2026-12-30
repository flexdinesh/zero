<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/mark-dark.svg">
  <img src="docs/brand/mark-light.svg" alt="Zero logo" width="64" height="64">
</picture>

# Zero

**The code viewer for the agentic era.**

[Website](https://zero.hoplabs.dev) · [Docs](https://zero.hoplabs.dev/docs/) · [Quick start](#quick-start) · [Contributing](CONTRIBUTING.md)

[![Latest release](https://img.shields.io/github/v/release/flexdinesh/zero?label=release)](https://github.com/flexdinesh/zero/releases/latest)
[![MIT license](https://img.shields.io/github/license/flexdinesh/zero)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/cover-dark.webp">
  <img src="docs/readme/cover-light.webp" alt="The reader comments on a line in zero's Source view and asks an agent CLI to resolve it; the agent runs zero feedback show, edits the line live in zero, and replies with zero feedback reply --resolve" width="880">
</picture>

<sub>Comment on a line, ask your agent to resolve it, and watch the fix and its reply land in zero.</sub>

</div>

Browse files and review what agents change: diffs, commits, branches, and the
walkthroughs agents publish. Comment on a line and the agent answers in the
thread. Fix a line in place. Desktop app, browser, or a remote box served to
your laptop.

## Quick start

```sh
curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh
zero .
```

macOS and Linux, no sudo. This installs the CLI and the desktop app, then opens
the current folder. [CLI only, updates, and uninstall →](https://zero.hoplabs.dev/docs/getting-started/)

## Usage

- **[Explore code](https://zero.hoplabs.dev/docs/explore/).** Every file, search, and go to definition.
  One Go binary, a 9 MB CLI download, no Electron.
- **[Review changes](https://zero.hoplabs.dev/docs/review/).** Switch between worktrees and read
  uncommitted work, commits, and branches as one live diff.
- **[Comment on code](https://zero.hoplabs.dev/docs/code-feedback/).** Mark a line. Your agent fixes it
  and replies in the thread.
- **[Comment on a web page](https://zero.hoplabs.dev/docs/browser-feedback/).** Open your app in the
  built-in browser, local or deployed, and point at what to change. Experimental.
- **[Follow a walkthrough](https://zero.hoplabs.dev/docs/walkthroughs/).** Your agent guides you through
  its change, step by step.
- **[Connect your agent](https://zero.hoplabs.dev/docs/agents/).** Any agent works, over the CLI or MCP.
  `zero mcp config` prints the setup.
- **[Work remotely](https://zero.hoplabs.dev/docs/remote/).** Open a remote box with
  `zero ~/code --remote`, or a container with `zero attach docker://web`.

## License

[MIT](LICENSE)
