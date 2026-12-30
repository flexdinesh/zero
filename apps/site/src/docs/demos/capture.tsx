// This entry only runs in the offline exporter. Never install a virtual
// clock on a docs page, where it would also stop navigation and search.
import type { ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { installVirtualClock } from '../../landing/kit/clock'
import '../../landing/scenes/tokens.css'
import '../../landing/scenes/zero.css'
import '@fontsource-variable/jetbrains-mono'
import { FeedbackScene, WalkthroughsScene } from './Agents'
import { McpScene, RemoteScene } from './Connections'
import { ExplorerScene } from './Files'
import { GettingStartedScene, UsageScene } from './Start'
import { WebsiteScene } from './Website'

const scenes: Record<string, ComponentType> = {
  'getting-started': GettingStartedScene,
  usage: UsageScene,
  remote: RemoteScene,
  explorer: ExplorerScene,
  walkthroughs: WalkthroughsScene,
  'code-feedback': FeedbackScene,
  'ui-feedback': WebsiteScene,
  mcp: McpScene,
}

declare global {
  interface Window {
    captureDemo: (name: string, fps: number) => Promise<void>
    stepDemo: () => Promise<{ end: boolean; changed: boolean }>
  }
}

window.captureDemo = async (name, fps) => {
  const Scene = scenes[name]
  if (!Scene) throw new Error('Unknown demo ' + name)
  // The kit fixes some words' widths on mount: a face that loads later clips them.
  await Promise.all(['Inter Variable', 'JetBrains Mono Variable'].map((face) => document.fonts.load(`13px "${face}"`)))
  const clock = installVirtualClock({ fps })
  const root = document.createElement('div')
  root.className = 'landing'
  root.dataset.ssFill = ''
  document.body.append(root)
  createRoot(root).render(<Scene />)

  // A hold can last several seconds. Reuse the previous PNG while both
  // the DOM and CSS stand still, including one last capture after motion.
  let changed = true
  new MutationObserver(() => { changed = true }).observe(root, {
    attributes: true, childList: true, characterData: true, subtree: true,
  })
  window.stepDemo = async () => {
    await clock.step()
    while (clock.layoutPending) await clock.flushLayout()
    const moving = document.getAnimations().length > 0
    const frame = { end: Boolean(root.querySelector('[data-mark="end"]')), changed: changed || moving }
    changed = moving
    return frame
  }
}
