'use client'

import { Pause, Play, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import './guide-demo.css'

const descriptions = {
  'getting-started': 'Install the CLI and desktop app, then open the current folder in Zero.',
  usage: 'Switch from the main worktree to the cache worktree in the project picker.',
  explorer: 'Find README.md by name and switch from Source to Preview.',
  remote: 'Serve a project on a remote host and connect to it from a laptop.',
  walkthroughs: 'Ask an agent to explain session expiry and follow the walkthrough to the code.',
  'code-feedback': 'Ask why a session uses issuedAt and read the agent’s reply on the selected line.',
  'ui-feedback': 'Select Play album on localhost, then watch a local agent add a play icon and a blue fill.',
  mcp: 'Configure the Zero MCP server for Codex and ask it to read open feedback.',
}

type Playback = 'auto' | 'playing' | 'paused' | 'ended'

export function GuideDemo({ name }: { name: keyof typeof descriptions }) {
  const frame = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [asset, setAsset] = useState('')
  const [visible, setVisible] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [playback, setPlayback] = useState<Playback>('auto')
  const description = descriptions[name]
  const paused = playback === 'paused' || (playback === 'auto' && waiting)

  useEffect(() => {
    const element = frame.current
    if (!element) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    const preference = () => setPlayback(motion.matches ? 'paused' : 'auto')
    const update = () => {
      const theme = document.documentElement.dataset.vocsTheme === 'dark' ? 'dark' : 'light'
      const width = element.clientWidth < 560 ? 358 : 720
      setAsset(`/demos/${name}-${width}-${theme}`)
    }

    const size = new ResizeObserver(update)
    const theme = new MutationObserver(update)
    // On tall screens both feedback demos can be visible. Give the first
    // one priority until it finishes or scrolls away. A direct link into
    // UI feedback still starts that demo immediately.
    const article = element.closest('article')
    const first = article?.querySelector('.guide-demo')
    const prior = first && first !== element ? first : null
    let priorVisible = false
    const checkQueue = () => setWaiting(priorVisible && !prior?.hasAttribute('data-ended'))
    const queue = new MutationObserver(checkQueue)
    if (prior) queue.observe(prior, { attributes: true, attributeFilter: ['data-ended'] })
    const viewport = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.target === prior) priorVisible = entry.intersectionRatio >= 0.5
        else setVisible(entry.intersectionRatio >= 0.5)
      }
      checkQueue()
    }, { threshold: 0.5 })
    if (prior) viewport.observe(prior)
    const pauseForOtherDemo = (event: Event) => {
      if (event.target instanceof HTMLVideoElement && event.target !== video.current && !video.current?.paused) {
        setPlayback('paused')
      }
    }
    article?.addEventListener('play', pauseForOtherDemo, true)
    preference()
    update()
    size.observe(element)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-vocs-theme'] })
    viewport.observe(element)
    motion.addEventListener('change', preference)
    return () => {
      size.disconnect()
      theme.disconnect()
      queue.disconnect()
      viewport.disconnect()
      article?.removeEventListener('play', pauseForOtherDemo, true)
      motion.removeEventListener('change', preference)
    }
  }, [name])

  useEffect(() => {
    const element = video.current
    if (!element || !asset) return
    if (paused || playback === 'ended' || !visible) return

    // A paused tab or an offscreen demo resumes at the same position. The
    // poster alone is sufficient until the first play, including reduced motion.
    let active = true
    const sync = () => {
      if (document.hidden) {
        element.pause()
        return
      }
      if (!element.hasAttribute('src')) element.src = asset + '.mp4'
      element.play().catch(() => {
        if (active && !document.hidden) setPlayback('paused')
      })
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', sync)
      element.pause()
    }
  }, [asset, visible, paused, playback])

  function replay() {
    if (!video.current) return
    video.current.currentTime = 0
    setPlayback('playing')
  }

  return (
    <div ref={frame} className="guide-demo" role="group" aria-label={description}
      data-ended={playback === 'ended' || undefined}>
      <video key={asset} ref={video} muted playsInline preload="none" aria-label={description}
        poster={asset ? asset + '.webp' : undefined} onEnded={() => setPlayback('ended')} />
      <div className="guide-demo-controls">
        {playback !== 'ended' && (
          <button type="button" onClick={() => setPlayback(paused ? 'playing' : 'paused')}>
            {paused ? <Play /> : <Pause />}{paused ? 'Play' : 'Pause'}
          </button>
        )}
        <button type="button" onClick={replay}><RotateCcw />Replay</button>
        <span>Synthetic demo</span>
      </div>
    </div>
  )
}
