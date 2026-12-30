'use client'

import { ChevronDownIcon, ChevronRightIcon, FileIcon, FileTextIcon, FolderIcon, FolderOpenIcon, SearchIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Field, Kbd, Popover, Row, Segmented, Stage, States, type Act } from '../../landing/kit'
import { Page, SourceLine, Tabs, TsIcon, ZeroWindow, fn, kw, num, str } from '../../landing/scenes/app'
import { demoSpeed } from './timing'
import './files.css'

const frame = {
  width: 720, height: 350,
  compact: { below: 560, width: 358, height: 300 },
  cursor: { at: { wide: { x: 620, y: 255 }, compact: { x: 302, y: 220 } }, idle: 1050, ripple: true },
  className: 'zs guide-files',
}

const files = ['health.ts', 'orders.ts', 'routes.ts', 'server.ts', 'config.yaml', 'package.json', 'README.md']

function fileIcon(name: string) {
  if (name.endsWith('.ts')) return <TsIcon />
  if (name.endsWith('.md')) return <FileTextIcon />
  return <FileIcon />
}

function Explorer({ file }: { file: string }) {
  return (
    <div className="gf-tree">
      <div className="gf-project">api <span>main</span><SearchIcon /></div>
      <Row pad={4} lead={<><ChevronRightIcon /><FolderIcon /></>} title="docs" />
      <Row pad={4} lead={<><ChevronDownIcon /><FolderOpenIcon /></>} title="src" />
      {files.map((name) => (
        <Row key={name} pad={4} className={name.endsWith('.ts') ? 'gf-child' : ''} selected={file === name} lead={fileIcon(name)} title={name} />
      ))}
    </div>
  )
}

function FileWindow({ file, previous, tools, children }: {
  file: string
  previous?: string
  tools?: ReactNode
  children: ReactNode
}) {
  const tabs = previous ? [{ name: previous, icon: fileIcon(previous) }] : []
  return (
    <ZeroWindow title={file + ' · api'} active="files" side={<Explorer file={file} />}>
      <Tabs tabs={[...tabs, { name: file, icon: fileIcon(file), active: true }]} trailing={tools} />
      <Page>{children}</Page>
      <span data-target="margin" className="gf-margin" />
    </ZeroWindow>
  )
}

function Source({ lines }: { lines: ReactNode[] }) {
  return (
    <div className="zs-lines">
      {lines.map((code, i) => <SourceLine key={i} line={{ n: i + 1, code }} />)}
    </div>
  )
}

function Config() {
  return <Source lines={[
    <>{fn('server')}:</>,
    <>{'  '}{fn('host')}: {str('localhost')}</>,
    <>{'  '}{fn('port')}: {num('8080')}</>,
    <>{'  '}{fn('timeout')}: {str('30s')}</>,
    '',
    <>{fn('logging')}:</>,
    <>{'  '}{fn('level')}: {str('info')}</>,
    <>{'  '}{fn('format')}: {str('json')}</>,
    '',
    <>{fn('metrics')}:</>,
    <>{'  '}{fn('enabled')}: {kw('true')}</>,
  ]} />
}

type Browse = { picker: boolean; query: string; opened: boolean; preview: boolean }
const browse: Browse = { picker: false, query: '', opened: false, preview: false }

async function browseFiles(a: Act<Browse>) {
  await a.wait(1000)
  await a.key('cmd+p')
  await a.set({ picker: true })
  await a.wait(1200)
  await a.type('query', 'readme', { interval: 190 })
  await a.wait(1250)
  await a.key('enter')
  await a.set({ picker: false, opened: true })
  await a.wait(1600)
  await a.move('preview')
  await a.wait(450)
  await a.click()
  await a.set({ preview: true })
  await a.wait(400)
  await a.move(a.center('margin'))
  await a.wait(2200)
  a.mark('end')
}

function GoToFile({ picker, query }: Browse) {
  return (
    <Popover show={picker} origin="top" className="gf-dialog">
      <Field focused={picker} leading={<SearchIcon size={15} />} placeholder="Search files by name" value={query} trailing={<Kbd keys={['Esc']} />} />
      {query ? ['.', 'docs'].map((folder, i) => (
        <Row key={folder} pad={8} selected={i === 0} lead={<FileTextIcon />}
          title={<><span className="gf-match">{'README'.slice(0, query.length)}</span>{'README'.slice(query.length)}.md</>} meta={i ? folder : undefined} />
      )) : (
        <>
          <div className="gf-group">recently opened</div>
          <Row pad={8} selected lead={<FileIcon />} title="config.yaml" />
          <Row pad={8} lead={<TsIcon />} title="routes.ts" meta="src" />
        </>
      )}
    </Popover>
  )
}

function Readme({ preview }: { preview: boolean }) {
  return (
    <States className="gf-document" align="start" value={preview ? 'preview' : 'source'} states={{
      source: <Source lines={[
        kw('# Orders API'), '', 'Create and track orders locally.', '', kw('## Quick start'), '',
        str('```sh'), 'npm install', 'npm start', str('```'),
      ]} />,
      preview: (
        <div className="gf-page">
          <div className="gf-title">Orders API</div>
          <div>Create and track orders locally.</div>
          <div className="gf-subtitle">Quick start</div>
          <div className="gf-block">{fn('npm')} install<br />{fn('npm')} start</div>
        </div>
      ),
    }} />
  )
}

export function ExplorerScene() {
  return (
    <Stage speed={demoSpeed} {...frame} play="once" initial={browse} poster={{ ...browse, opened: true, preview: true }} script={browseFiles}>
      {(s) => (
        <>
          <FileWindow file={s.opened ? 'README.md' : 'config.yaml'} previous={s.opened ? 'config.yaml' : undefined}
            tools={<Segmented items={['Source', s.opened ? 'Preview' : 'Format']} targets={[undefined, 'preview']} cursor="hand" value={s.preview ? 1 : 0} />}>
            {s.opened ? <Readme preview={s.preview} /> : <Config />}
          </FileWindow>
          <GoToFile {...s} />
        </>
      )}
    </Stage>
  )
}
