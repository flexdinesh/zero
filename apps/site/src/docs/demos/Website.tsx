'use client'

import {
  ArrowLeft, ArrowRight, AudioLines, Check, ChevronDown, ChevronRight, ChevronUp,
  Ellipsis, Eye, Heart, MessageSquarePlus, Play, RotateCw,
} from 'lucide-react'
import { memo } from 'react'
import { Button, Draft, Popover, Prompt, Stage, Window, type Act } from '../../landing/kit'
import { Tabs } from '../../landing/scenes/app'
import { demoSpeed } from './timing'
import './website.css'

const note = 'Use a blue fill and add a play icon.'
const start = {
  server: true, picking: false, composing: false, draft: '', sent: false,
  agent: false, received: false, fixed: false, resolved: false,
}
type Scene = typeof start

async function review(a: Act<Scene>) {
  await a.wait(1800)
  await a.set({ server: false })
  await a.wait(820)
  await a.click('comment')
  await a.set({ picking: true })
  await a.wait(380)
  await a.move({ at: 'save', x: 0.8 })
  await a.wait(460)
  await a.click()
  await a.set({ composing: true })
  await a.wait(420)
  await a.type('draft', note, { interval: 43 })
  await a.wait(500)
  await a.click('send')
  await a.set({ composing: false, picking: false, sent: true })
  await a.move({ at: 'album', x: 0.6, y: 0.8 })
  await a.move({ wide: { x: 374, y: 368 }, compact: { x: 292, y: 324 } }, { duration: 320 })
  await a.wait(430)
  await a.set({ agent: true })
  await a.wait(680)
  await a.set({ received: true })
  await a.wait(1550)
  await a.set({ fixed: true })
  await a.wait(900)
  await a.set({ resolved: true })
  await a.wait(1750)
  await a.set({ agent: false })
  await a.wait(1050)
  a.mark('end')
}

// Artwork for the fictional album on the local music site.
function ridge(layer: number) {
  const points = Array.from({ length: 241 }, (_, x) => {
    const phase = layer * 3.2
    const summit = Math.sin(x / 43 + phase) * 18 + Math.cos(x / 17 + phase) * 5
    const rock = Math.cos(x / 4 + phase) * 1.5 + Math.sin(x * 37 + phase) * 1.2
    return `${x},${(117 + layer * 16 + summit + rock).toFixed(1)}`
  })
  return `M0,240 L${points.join(' ')} V240Z`
}

const ridges = ['#ff8c48', '#f7522a', '#de3530', '#8e253b', '#562348', '#2e2148', '#19172c'].map(
  (fill, layer) => <path key={fill} fill={fill} d={ridge(layer)} />,
)

const Release = memo(function Release() {
  return (
    <div className="site-release" data-target="album">
      <div className="site-vinyl" />
      <svg className="site-sleeve" viewBox="0 0 240 240" aria-hidden>
        <defs>
          <linearGradient id="sunrise" x2="0" y2="1">
            <stop stopColor="#ff5736" /><stop offset=".7" stopColor="#ffd27b" />
          </linearGradient>
          <filter id="grain">
            <feTurbulence baseFrequency=".82" numOctaves="3" seed="8" stitchTiles="stitch" />
          </filter>
        </defs>
        <rect width="240" height="240" fill="url(#sunrise)" />
        <circle cx="133" cy="111" r="72" fill="#fff2bb" />
        {ridges}
        <rect width="240" height="240" filter="url(#grain)" opacity=".28" style={{ mixBlendMode: 'overlay' }} />
        <text x="16" y="27" fontSize="11" fontWeight="650" letterSpacing="2.4" fill="#381f31">NIKO VALE</text>
        <text x="14" y="224" fontSize="28" fontWeight="700" letterSpacing="-1.8" fill="#fff8ed">Daybreak</text>
      </svg>
    </div>
  )
})

function Album({ s }: { s: Scene }) {
  return (
    <div className="site-shop">
      <div className="site-nav">
        <strong><AudioLines strokeWidth={2.8} size={20} />Sona</strong>
        <span>Discover</span><span>Library</span><Ellipsis size={17} />
      </div>
      <div className="site-details">
        <div className="site-name">Daybreak</div>
        <div className="site-meta">Niko Vale <span>·</span> 10 tracks <span>·</span> 38 min</div>
        <div className="site-actions">
          <div className="site-save" data-pick={s.picking || undefined} data-fixed={s.fixed || undefined}>
            <Button data-target="save" icon={s.fixed ? <Play fill="currentColor" size={14} /> : undefined}>Play album</Button>
            <span className="site-pin" data-show={s.sent} data-resolved={s.resolved}>1</span>
          </div>
          <Heart size={19} strokeWidth={1.7} />
        </div>
      </div>
      <Release />
    </div>
  )
}

function Composer({ s }: { s: Scene }) {
  return (
    <Popover show={s.composing} origin="bottom left" className="site-composer">
      <div className="site-label">button · Play album <ChevronUp /><ChevronDown /></div>
      <Draft editing full={note} value={s.draft} placeholder="What should change here?" />
      <div className="site-send">
        <Button size="small" variant="ghost"><span>Cancel</span></Button>
        <Button size="small" variant="primary" data-target="send"><span>Comment</span></Button>
      </div>
      <div className="site-foot"><ChevronRight />What's sent<span>sona · main</span></div>
    </Popover>
  )
}

export function WebsiteScene() {
  return (
    <Stage speed={demoSpeed} width={720} height={350} compact={{ below: 560, width: 358, height: 300 }}
      className="zs website" play="once" script={review} initial={start}
      poster={{ ...start, server: false, sent: true, fixed: true, resolved: true }}
      cursor={{ at: { wide: { x: 366, y: 125 }, compact: { x: 198, y: 104 } }, idle: 750, ripple: true }}>
      {(s) => (
        <>
          <Window className="zs-window site-browser"
            lead={<Tabs tabs={[{ name: 'Daybreak · Sona', active: true }]} />}
            toolbar={<span className="site-project">Zero · sona</span>}>
            <div className="site-toolbar">
              <div className="site-history"><ArrowLeft /><ArrowRight /><RotateCw /></div>
              <span className="site-address"><span>localhost:5173</span></span>
              <Button size="small" variant="ghost" data-target="comment" data-active={s.picking} icon={<MessageSquarePlus />}>Comment</Button>
              <Eye />
            </div>
            <Album s={s} />
          </Window>
          <Window chrome="terminal" title="sona · local server" className="site-server" data-show={s.server}>
            <Prompt path="sona">pnpm dev</Prompt>
            <div><span className="ok">Local</span>  http://localhost:5173/</div>
          </Window>
          <Composer s={s} />
          <Window chrome="terminal" title="Local agent · sona" className="site-agent" data-show={s.agent}>
            <Prompt path="sona">zero feedback wait --quiet 0</Prompt>
            <div data-show={s.received}>#1 · button “Play album”</div>
            <div className="site-note" data-show={s.received}>{note}</div>
            <div className="ok" data-show={s.fixed}><Check size={13} /> Updated Album.tsx</div>
            <div className="ok" data-show={s.resolved}><Check size={13} /> Resolved thread 1</div>
          </Window>
        </>
      )}
    </Stage>
  )
}
