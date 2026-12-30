'use client'

import {
  ArrowLeftIcon, BookOpenIcon, CheckIcon, ChevronDownIcon, ChevronLeftIcon, ChevronRightIcon, CircleDotIcon,
  EllipsisIcon, GitBranchIcon, MapPinIcon, MessageSquareTextIcon, PanelLeftIcon, RouteIcon, XIcon,
} from 'lucide-react'
import { Fragment } from 'react'
import { Button, Caret, Collapse, Draft, Roll, Row, Stage, States, Tooltip, Window, type Act } from '../../landing/kit'
import { Page, SourceLine, Tabs, TsIcon, ZeroWindow, fn, kw, num, v, type SourceLineSpec } from '../../landing/scenes/app'
import { demoSpeed } from './timing'
import './agents.css'

const compact = { below: 560, width: 358, height: 300 }
const cursor = { at: { wide: { x: 520, y: 180 }, compact: { x: 285, y: 170 } }, idle: 900, ripple: true }

const source: SourceLineSpec[] = [
  { n: 1, code: <>{kw('const')} {v('limit')} {kw('=')} {num('30')} {kw('*')} {num('60')} {kw('*')} {num('1000')}</> },
  { n: 2, code: <>{kw('function')} {fn('expired')}({v('session')}) {'{'}</> },
  { n: 3, code: <>{'  '}{kw('const')} {v('start')} {kw('=')} {v('session')}.{v('issuedAt')}</> },
  { n: 4, code: <>{'  '}{kw('return')} <span className="zs-type">Date</span>.{fn('now')}() {kw('-')} {v('start')} {kw('>=')} {v('limit')}</> },
  { n: 5, code: '}' },
  { n: 6, code: '' },
  { n: 7, code: <>{kw('export function')} {fn('check')}({v('session')}) {'{'}</> },
  { n: 8, code: <>{'  '}{kw('if')} ({fn('expired')}({v('session')})) {'{'}</> },
  { n: 9, code: <>{'    '}{kw('return')} {fn('signOut')}()</> },
  { n: 10, code: '  }' },
  { n: 11, code: <>{'  '}{kw('return')} {v('session')}</> },
  { n: 12, code: '}' },
]

type AgentState = 'hidden' | 'ready' | 'pasted' | 'sent' | 'done'

function Agent({ state, topic }: { state: AgentState; topic?: string }) {
  const tour = topic !== undefined
  const pasted = state !== 'hidden' && state !== 'ready'
  const sent = state === 'sent' || state === 'done'
  return (
    <Window chrome="terminal" title="Coding agent · api" className="zga-agent" data-show={state !== 'hidden' || undefined}>
      <div className="ss-term__path">{tour ? 'Zero · Walkthroughs' : 'Zero · Feedback'}</div>
      <div className="ss-term__cmd">
        › {pasted && (tour ? <>Walk me through: {topic}</> : 'Address review feedback fb-3k2q8m…')}
        {!sent && <Caret still={Boolean(topic)} />}
      </div>
      <Collapse open={sent}>
        <div className="zga-command">{tour ? 'zero walkthrough publish tour.json' : 'zero feedback show fb-3k2q8m'}</div>
        <Collapse open={state === 'done'}>
          <span className="ok">{tour ? 'Published “Session expiry”' : 'Replied to thread 1'}</span>
        </Collapse>
      </Collapse>
    </Window>
  )
}

type Tour = {
  copied: boolean
  agent: AgentState
  topic: string
  view: 'setup' | 'published' | 'overview' | 'first' | 'second'
}

const tourStart: Tour = { copied: false, agent: 'hidden', topic: '', view: 'setup' }

async function walkthrough(a: Act<Tour>) {
  await a.wait(550)
  await a.click('setup')
  await a.set({ copied: true })
  await a.wait(750)
  await a.set({ agent: 'ready' })
  await a.wait(480)
  await a.key('cmd+v')
  await a.set({ agent: 'pasted' })
  await a.wait(400)
  await a.type('topic', 'session expiry', { interval: 65 })
  await a.wait(350)
  await a.key('enter')
  await a.set({ agent: 'sent' })
  await a.wait(950)
  await a.set({ agent: 'done', view: 'published' })
  await a.wait(960)
  await a.set({ agent: 'hidden' })
  await a.wait(450)
  await a.click('tour')
  await a.set({ view: 'overview' })
  await a.wait(900)
  await a.click('start')
  await a.set({ view: 'first' })
  await a.wait(1850)
  await a.click('next')
  await a.set({ view: 'second' })
  await a.wait(1450)
  a.mark('end')
}

const steps = [
  { title: 'Read the start time', line: 3 },
  { title: 'Check the age', line: 4 },
  { title: 'Sign out', line: 9 },
]

function TourSidebar({ view, copied }: Tour) {
  const opened = view !== 'setup' && view !== 'published'
  return (
    <>
      <div className="zga-head">Walkthroughs {opened && <ArrowLeftIcon />}<MessageSquareTextIcon /></div>
      <Collapse open={view === 'setup'}>
        <div className="zga-setup">
          <Row lead={copied ? <CheckIcon /> : '1'} title="Copy the setup prompt" />
          <Button icon={copied ? <CheckIcon /> : <MessageSquareTextIcon />} data-target="setup">
            {copied ? 'Copied to clipboard' : 'Copy prompt'}
          </Button>
          <Row lead="2" title="Paste it into your agent" />
          <Row lead="3" title="Ask what to explain" />
          <Collapse open={copied}><div className="zga-waiting">Waiting for your agent…</div></Collapse>
        </div>
      </Collapse>
      <Collapse open={view === 'published'} reveal="drop">
        <Row className="zga-new" unread title="Session expiry" subtitle="3 steps · just now"
          lead={<RouteIcon />} data-target="tour" data-cursor="pointer" />
      </Collapse>
      <Collapse open={opened} reveal="drop">
        <Row title="Session expiry" subtitle="3 steps · just now" />
        <Row lead={<BookOpenIcon />} pad={8} title="Overview" selected={view === 'overview'} />
        {steps.map(({ title, line }, index) => (
          <Row key={title} pad={8} title={title} subtitle={`session.ts:${line}`}
            lead={<>{view === 'second' && index === 0 ? <CheckIcon /> : index + 1}<TsIcon /></>}
            selected={view === 'first' && index === 0 || view === 'second' && index === 1} />
        ))}
      </Collapse>
    </>
  )
}

function TourDocument({ view }: Tour) {
  const second = view === 'second'
  const reading = view === 'first' || second
  const cover = view === 'overview'
  const step = second ? 2 : 1
  const tourTab = { name: 'Session expiry', icon: <RouteIcon />, active: cover }
  const fileTab = { name: 'session.ts', icon: <TsIcon />, active: !cover }
  return (
    <>
      <Tabs tabs={cover ? [tourTab] : reading ? [tourTab, fileTab] : [fileTab]} />
      <Page>
        <Collapse open={cover} reveal="drop">
          <div className="zga-cover">
            <div className="zga-meta">Walkthrough · 3 steps · just now</div>
            <div className="zga-title">Session expiry</div>
            How the API limits every session to 30 minutes.
            <div><Button variant="primary" data-target="start">Start walkthrough</Button></div>
            {steps.map(({ title, line }, i) => <Row key={line} title={title} lead={i + 1} meta={`session.ts:${line}`} pad={8} />)}
          </div>
        </Collapse>
        <Collapse open={!cover}>
          <Collapse open={reading}>
            <div className="zga-panel">
              <div className="zga-controls">
                <ChevronDownIcon />
                <Roll className="zga-meta">{`Step ${step} of 3`}</Roll>
                <Roll variant="fade">{steps[step - 1].title}</Roll>
                <MessageSquareTextIcon /><ChevronLeftIcon />
                <span className="zga-icon" data-target="next" data-cursor="pointer"><ChevronRightIcon /></span>
                <XIcon />
              </div>
              <div className="zga-progress"><span data-current={!second || undefined} /><span data-current={second || undefined} /><span /></div>
              <States align="start" value={second ? 'age' : 'start'} states={{
                start: 'The server records issuedAt when you sign in. It stays fixed as you browse.',
                age: 'After 30 minutes the session expires, even if you’re still using the app.',
              }} />
            </div>
          </Collapse>
          <div className="zs-lines" data-reading={reading || undefined}>
            {source.map((line) => {
              const highlight = reading && line.n === steps[step - 1].line
              return (
                <Fragment key={line.n}>
                  <SourceLine line={{ ...line, highlight }} />
                  {(line.n === 3 || line.n === 4) && <Collapse open={highlight}>
                    <div className="zga-marker"><MapPinIcon />Step {line.n - 2}</div>
                  </Collapse>}
                </Fragment>
              )
            })}
          </div>
        </Collapse>
      </Page>
    </>
  )
}

export function WalkthroughsScene() {
  return (
    <Stage speed={demoSpeed} width={720} height={350} compact={compact} play="once" initial={tourStart} poster={{ ...tourStart, view: 'second' }}
      script={walkthrough} cursor={cursor} keys="top" className="zs zguide-agent">
      {(s) => (
        <>
          <ZeroWindow title="api" active="walkthroughs" data-sidebar={s.view === 'setup' || s.view === 'published' || undefined}
            side={<TourSidebar {...s} />}>
            <TourDocument {...s} />
          </ZeroWindow>
          <Agent state={s.agent} topic={s.topic} />
        </>
      )}
    </Stage>
  )
}

const question = 'Why use issuedAt here?'
type Feedback = {
  selected: boolean
  draft: string
  thread: 'closed' | 'writing' | 'posted' | 'answered'
  sidebar: boolean
  tooltip: boolean
  copied: boolean
  agent: AgentState
}

const feedbackStart: Feedback = {
  selected: false, draft: '', thread: 'closed', sidebar: false, tooltip: false, copied: false, agent: 'hidden',
}

async function feedback(a: Act<Feedback>) {
  await a.wait(550)
  await a.click('number')
  await a.set({ selected: true })
  await a.wait(470)
  await a.key('c')
  await a.set({ thread: 'writing' })
  await a.wait(500)
  await a.type('draft', question, { interval: 50 })
  await a.wait(450)
  await a.click('comment')
  await a.set({ thread: 'posted' })
  await a.wait(720)
  if (a.layout === 'compact') {
    await a.click('sidebar')
    await a.set({ sidebar: true })
    await a.wait(480)
  }
  await a.move('copy')
  await a.wait(230)
  await a.set({ tooltip: true })
  await a.wait(680)
  await a.click()
  await a.set({ tooltip: false, copied: true })
  await a.wait(800)
  await a.set({ agent: 'ready' })
  await a.wait(480)
  await a.key('cmd+v')
  await a.set({ agent: 'pasted' })
  await a.wait(700)
  await a.key('enter')
  await a.set({ agent: 'sent' })
  await a.wait(950)
  await a.set({ agent: 'done' })
  await a.wait(800)
  await a.set({ agent: 'hidden', sidebar: false })
  await a.wait(420)
  await a.set({ thread: 'answered', copied: false })
  await a.wait(1450)
  a.mark('end')
}

function FeedbackSidebar({ thread, copied }: Feedback) {
  const posted = thread === 'posted' || thread === 'answered'
  return (
    <>
      <div className="zga-head">
        Feedback
        <span className="zga-icon" data-target="copy" data-cursor="pointer" data-disabled={!posted || undefined}>
          <States value={copied ? 'copied' : 'copy'} states={{ copy: <MessageSquareTextIcon />, copied: <CheckIcon /> }} />
        </span>
        <EllipsisIcon />
      </div>
      <Collapse open={copied}><div className="zga-notice">Prompt copied to clipboard. Paste it into your coding agent.</div></Collapse>
      <Row lead={<GitBranchIcon />} title="feature/session-expiry" subtitle={posted ? 'fb-3k2q8m · 1 thread' : undefined} />
      <Collapse open={!posted}>
        <div className="zga-setup">
          <Row lead="1" title="Comment on code" subtitle="Select lines, then press C." />
          <Row lead="2" title="Copy the prompt" />
          <Row lead="3" title="Paste it into your agent" />
        </div>
      </Collapse>
      <Collapse open={posted} reveal="drop">
        <Row lead={<TsIcon />} title="session.ts" pad={8} />
        <Row selected lead={<CircleDotIcon />} title={question}
          subtitle={<Roll>{thread === 'answered' ? 'session.ts:3 · agent' : 'session.ts:3 · you'}</Roll>} />
      </Collapse>
    </>
  )
}

function Thread({ thread, draft }: Feedback) {
  const writing = thread === 'writing'
  return (
    <div className="zga-thread">
      <div className="zga-meta">
        <States align="start" value={writing ? 'new' : 'open'} states={{ new: 'New comment', open: <><CircleDotIcon />Open</> }} />
        session.ts:3
      </div>
      <div className="zga-author">you</div>
      <Draft value={draft} editing={writing} full={question} placeholder="Leave a comment" />
      <Collapse open={writing}>
        <div className="zga-actions">
          <Button variant="ghost" size="small">Cancel</Button>
          <Button variant="primary" size="small" data-target="comment">Comment</Button>
        </div>
      </Collapse>
      <Collapse open={thread === 'answered'} reveal="drop">
        <div className="zga-author zga-replier">agent</div>
        Activity changes lastSeen. Using issuedAt keeps the 30-minute limit fixed.
      </Collapse>
    </div>
  )
}

export function FeedbackScene() {
  return (
    <Stage speed={demoSpeed} width={720} height={350} compact={compact} play="once" initial={feedbackStart}
      poster={{ ...feedbackStart, selected: true, draft: question, thread: 'answered' }}
      script={feedback} cursor={cursor} keys="top" className="zs zguide-agent">
      {(s, rect, layout) => (
        <>
          <ZeroWindow title="session.ts · api" active="feedback" data-sidebar={s.sidebar || undefined} side={<FeedbackSidebar {...s} />}>
            <Tabs tabs={[{ name: 'session.ts', icon: <TsIcon />, active: true }]} trailing={layout === 'compact'
              ? <span className="zga-icon" data-target="sidebar" data-cursor="pointer"><PanelLeftIcon /></span> : undefined} />
            <Page>
              <div className="zs-lines">
                {source.map((line) => line.n === 3 ? (
                  <Fragment key={line.n}>
                    <div className="zs-line zs-src" data-selected={s.selected || undefined}>
                      <span className="zs-ln" data-target="number" data-cursor="pointer">{line.n}</span>
                      <span className="zs-code">{line.code}</span>
                    </div>
                    <Collapse open={s.thread !== 'closed'} reveal="drop"><Thread {...s} /></Collapse>
                  </Fragment>
                ) : <SourceLine key={line.n} line={line} />)}
              </div>
            </Page>
          </ZeroWindow>
          <Tooltip show={s.tooltip} at={rect('copy')}>Copy Prompt</Tooltip>
          <Agent state={s.agent} />
        </>
      )}
    </Stage>
  )
}
