'use client'

import {
  CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon,
  FileCodeIcon, FileIcon, FileTextIcon, FolderGit2Icon, FolderIcon, FolderOpenIcon,
  GitBranchIcon, GitForkIcon, SearchIcon,
} from 'lucide-react'
import { Caret, Collapse, Field, Kbd, Popover, Prompt, Row, Stage, Window, type Act } from '../../landing/kit'
import { Mark } from '../../landing/Mark'
import { Page, SourceLine, Tabs, ZeroWindow, fn, num, str } from '../../landing/scenes/app'
import { demoSpeed } from './timing'
import './start.css'

const layout = { width: 720, height: 350, compact: { below: 560, width: 358, height: 300 } }
const cursor = { at: { wide: { x: 425, y: 212 }, compact: { x: 265, y: 188 } }, ripple: true, idle: 1250 }
const home = '/Users/lee/'
const install = 'curl -fsSL https://raw.githubusercontent.com/flexdinesh/zero/main/scripts/install.sh | sh'

type Page = 'Welcome' | 'README.md' | 'cache.yaml'

function Explorer({ repo, page, picking }: { repo: string; page: Page; picking: boolean }) {
  const linked = page === 'cache.yaml'
  return (
    <>
      <div className="zstart-head">
        {repo}<ChevronDownIcon />
        <span data-target="branch" data-cursor="pointer" data-open={picking || undefined}>
          {linked ? <GitForkIcon className="zstart-fork" /> : <GitBranchIcon />}
          {linked ? 'cache' : 'main'}
        </span>
        <SearchIcon />
      </div>
      <div className="zstart-tree">
        {['docs', 'src', 'tests'].map((name) => (
          <Row key={name} pad={5} lead={<><ChevronRightIcon /><FolderIcon /></>} title={name} />
        ))}
        {linked && <Row pad={5} lead={<FileCodeIcon />} selected title="cache.yaml" />}
        <Row pad={5} lead={<FileIcon />} title="config.yaml" />
        <Row pad={5} lead={<FileTextIcon />} title="README.md" selected={page === 'README.md'} />
        {['package.json', 'tsconfig.json', 'vite.config.ts'].map((name) => (
          <Row key={name} pad={5} lead={<FileIcon />} title={name} />
        ))}
      </div>
    </>
  )
}

function Document({ page, repo }: { page: Page; repo: string }) {
  if (page === 'Welcome') {
    return (
      <div className="zstart-doc">
        <span className="zstart-path">Serving {home}{repo}</span>
        <div className="zstart-title"><Mark />Zero</div>
        <div>Browse, search, and review local files.</div>
        <div className="zstart-section">Start</div>
        <Row pad={6} lead={<FolderGit2Icon />} title="Open project…" meta={<Kbd keys={['⌘', 'O']} plain />} />
        <Row pad={6} lead={<FolderOpenIcon />} title="Open folder…" />
        <Row pad={6} lead={<SearchIcon />} title="Find a file" meta={<Kbd keys={['⌘', 'P']} plain />} />
      </div>
    )
  }
  if (page === 'README.md') {
    return (
      <div className="zstart-doc">
        <div className="zstart-title">Atlas</div>
        <div>Offline trail maps for hikers.</div>
        <div className="zstart-section">Run locally</div>
        <div className="zstart-block">pnpm install<br />pnpm dev</div>
        <div className="zstart-section">Map tiles</div>
        <div>Download a region before going offline.</div>
      </div>
    )
  }
  const lines = [
    <>{fn('tiles')}:</>,
    <>  {fn('mode')}: {str('disk')}</>,
    <>  {fn('ttl')}: {str('24h')}</>,
    <>  {fn('limit')}: {num('512')}</>,
    '',
    <>{fn('routes')}:</>,
    <>  {fn('mode')}: {str('memory')}</>,
    <>  {fn('ttl')}: {str('5m')}</>,
    <>  {fn('limit')}: {num('64')}</>,
  ]
  return <div className="zs-lines">{lines.map((code, i) => <SourceLine key={i} line={{ n: i + 1, code }} />)}</div>
}

function Workspace({ page, repo = 'atlas', picking = false }: { page: Page; repo?: string; picking?: boolean }) {
  return (
    <ZeroWindow title={`${page} · ${repo}`} active="files" side={<Explorer repo={repo} page={page} picking={picking} />}>
      <Tabs tabs={[{ name: page, active: true, icon: page === 'Welcome' ? <Mark /> : page === 'README.md' ? <FileTextIcon /> : <FileCodeIcon /> }]} />
      <Page><div key={repo + page} className="zstart-content"><Document page={page} repo={repo} /></div></Page>
    </ZeroWindow>
  )
}

const launch = { command: install, running: false, cli: false, app: false, open: '', launched: false }

async function start(a: Act<typeof launch>) {
  await a.wait(2100)
  await a.key('enter')
  await a.set({ running: true })
  await a.wait(850)
  await a.set({ cli: true })
  await a.wait(650)
  await a.set({ app: true })
  await a.wait(850)
  await a.type('open', 'zero .', { interval: 130 })
  await a.wait(800)
  await a.key('enter')
  await a.wait(400)
  await a.set({ launched: true })
  await a.wait(2500)
  a.mark('end')
}

export function GettingStartedScene() {
  return (
    <Stage speed={demoSpeed} {...layout} play="once" className="zs zstart zstart-launch" initial={launch}
      poster={{ command: install, running: true, cli: true, app: true, open: 'zero .', launched: true }}
      keys="bottom-right" script={start}>
      {(s) => (
        <div data-launched={s.launched || undefined}>
          <Window chrome="terminal" title="atlas · zsh" className="zstart-shell">
            <Prompt path="~/atlas">{s.command}{!s.running && <Caret still={s.command.length > 0} />}</Prompt>
            <Collapse open={s.cli}><div><span className="ok">✓</span> installed {home}.local/bin/zero</div></Collapse>
            <Collapse open={s.app}>
              <div><span className="ok">✓</span> installed /Applications/Zero.app</div>
              <Prompt path="~/atlas">{s.open}{!s.launched && <Caret still={s.open.length > 0} />}</Prompt>
            </Collapse>
          </Window>
          <Workspace page="Welcome" />
        </div>
      )}
    </Stage>
  )
}

const usage = { picker: false, query: '', switched: false }

async function switchWorktree(a: Act<typeof usage>) {
  await a.wait(1000)
  await a.move('branch', { duration: 820 })
  await a.wait(500)
  await a.click()
  await a.set({ picker: true })
  await a.wait(1900)
  await a.type('query', 'cache', { interval: 175 })
  await a.wait(1200)
  await a.move({ at: 'cache', x: 0.34 }, { duration: 740 })
  await a.wait(550)
  await a.click()
  await a.set({ picker: false, switched: true })
  await a.wait(3000)
  a.mark('end')
}

export function UsageScene() {
  return (
    <Stage speed={demoSpeed} {...layout} play="once" className="zs zstart" cursor={cursor}
      initial={usage} poster={{ ...usage, switched: true }} script={switchWorktree}>
      {(s) => (
        <>
          <Workspace page={s.switched ? 'cache.yaml' : 'README.md'} picking={s.picker} />
          <Popover show={s.picker} className="zstart-picker" origin="top">
            <Field focused value={s.query} placeholder="Filter worktrees" leading={<><GitBranchIcon /><ChevronLeftIcon />atlas</>} trailing={<Kbd keys={['Esc']} />} />
            <div className="zstart-label">atlas worktrees</div>
            <Collapse open={!s.query}>
              <Row pad={9} lead={<FolderGit2Icon />} title="main" meta={<span className="zstart-current"><CheckIcon />Current</span>} />
            </Collapse>
            <Row pad={9} lead={<GitForkIcon className="zstart-fork" />} title="cache" meta="atlas-cache" selected={Boolean(s.query)}
              data-target="cache" data-cursor="pointer" />
            <Collapse open={!s.query}>
              <Row pad={9} lead={<GitForkIcon className="zstart-fork" />} title="offline" meta="atlas-offline" />
            </Collapse>
          </Popover>
        </>
      )}
    </Stage>
  )
}
