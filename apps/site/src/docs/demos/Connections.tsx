'use client'

import { FileTextIcon, FolderIcon, GitBranchIcon, ServerIcon } from 'lucide-react'
import { Caret, Prompt, Stage, Window, type Act } from '../../landing/kit'
import { Page, Tabs, ZeroWindow } from '../../landing/scenes/app'
import { demoSpeed } from './timing'
import './connections.css'

const layout = { width: 720, height: 350, compact: { below: 560, width: 358, height: 300 } }
const initial = { command: '', output: false, next: false, pasted: false, result: false, query: '', sent: false, answered: false, copied: false }
type State = typeof initial
const remote = 'zero ~/atlas --remote'
const mcp = 'zero mcp config --agent codex'
const question = 'What feedback is open?'
const connect = "zero connect 'box:7971/…/home/lee/atlas'"

async function terminal(a: Act<State>, command: string) {
  await a.wait(650)
  await a.type('command', command, { interval: 67 })
  await a.wait(380)
  await a.key('enter')
  await a.set({ output: true })
  await a.wait(1750)
  if (command === mcp) {
    await a.set({ copied: true })
    await a.wait(360)
    await a.key('cmd+c')
  }
  await a.set({ next: true })
  await a.wait(800)
  await a.key('cmd+v')
  await a.set({ pasted: true })
  await a.wait(1100)
}

async function connectHost(a: Act<State>) {
  await terminal(a, remote)
  await a.key('enter')
  await a.wait(640)
  await a.set({ result: true })
  await a.wait(2300)
  a.mark('end')
}

async function configure(a: Act<State>) {
  await terminal(a, mcp)
  await a.key('cmd+s')
  await a.wait(650)
  await a.set({ result: true })
  await a.wait(550)
  await a.type('query', question, { interval: 51 })
  await a.key('enter')
  await a.set({ sent: true })
  await a.wait(880)
  await a.set({ answered: true })
  await a.wait(1800)
  a.mark('end')
}

function Project() {
  return (
    <div className="cx-files">
      <strong>atlas</strong>
      <span><GitBranchIcon />main</span>
      <span><FolderIcon />scripts</span>
      <span><FolderIcon />src</span>
      <span><FolderIcon />tests</span>
      <span><FileTextIcon />README.md</span>
    </div>
  )
}

export function RemoteScene() {
  return (
    <Stage speed={demoSpeed} {...layout} className="zs cx" initial={initial} play="once" script={connectHost}
      poster={{ ...initial, command: remote, output: true, next: true, pasted: true, result: true }}>
      {(s, _, size) => (
        <>
          <Window chrome="terminal" title="box · SSH" className="cx-shell" data-connected={s.result || undefined}>
            <Prompt>{s.command}{!s.output && <Caret />}</Prompt>
            <div className="cx-out" data-show={s.output}>serving directory: /home/lee/atlas</div>
            <div className="cx-out" data-show={s.output}>on your computer, run:</div>
            <div className="cx-out cx-white" data-show={s.output}>{connect}</div>
          </Window>
          <Window chrome="terminal" title="Laptop" className="cx-front" data-show={s.next && !s.result}>
            <Prompt>{s.pasted ? connect : ''}{!s.result && <Caret />}</Prompt>
          </Window>
          <ZeroWindow active="files" side={size === 'wide' ? <Project /> : undefined}
            title="Zero: box" className="cx-final" data-show={s.result}>
            <Tabs tabs={[{ name: 'README.md', icon: <FileTextIcon />, active: true }]} />
            <Page>
              <div className="cx-readme">
                <span><ServerIcon />box / atlas</span>
                <strong>Atlas</strong>
                <div>Offline trail maps for hikers.</div>
                <b>Build a map</b>
                <div>Choose a region and run the export.</div>
              </div>
            </Page>
          </ZeroWindow>
        </>
      )}
    </Stage>
  )
}

function Config() {
  return (
    <div className="cx-config">
      <div>[mcp_servers.zero]</div>
      <div>command = <span>"/usr/local/bin/zero"</span></div>
      <div>args = [<span>"mcp"</span>]</div>
    </div>
  )
}

export function McpScene() {
  return (
    <Stage speed={demoSpeed} {...layout} className="zs cx" initial={initial} play="once" script={configure}
      poster={{ ...initial, command: mcp, output: true, pasted: true, result: true, query: question, sent: true, answered: true }}>
      {(s) => (
        <>
          <Window chrome="terminal" title="Terminal" className="cx-shell" data-connected={s.result || undefined}>
            <Prompt>{s.command}{!s.output && <Caret />}</Prompt>
            <div className="cx-out" data-show={s.output} data-copied={s.copied && !s.next || undefined}><Config /></div>
          </Window>
          <Window title="~/.codex/config.toml" className="cx-editor" data-show={s.next && !s.result}>
            <div className="cx-out" data-show={s.pasted}><Config /></div>
          </Window>
          <Window chrome="terminal" title="Codex · atlas" className="cx-agent" data-show={s.result}>
            <Prompt path="atlas">{s.query}{!s.sent && <Caret />}</Prompt>
            <div className="cx-out" data-show={s.sent}>zero.feedback_show()</div>
            <div className="cx-out ok" data-show={s.answered}>1 open thread · src/map.ts:24</div>
            <div className="cx-out cx-white" data-show={s.answered}>“Handle an empty region list.”</div>
          </Window>
        </>
      )}
    </Stage>
  )
}
