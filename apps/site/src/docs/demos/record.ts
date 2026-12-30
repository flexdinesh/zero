// Run from the repository root with Node, Playwright Chromium and ffmpeg.
// Pass one or more scene names to regenerate just those exports.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { link, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chromium, type Browser } from '@playwright/test'
import { build } from 'vite'

const here = import.meta.dirname
const output = path.resolve(here, '../../../public/demos')
const names = ['getting-started', 'usage', 'explorer', 'walkthroughs', 'remote', 'mcp', 'code-feedback', 'ui-feedback']
const selected = process.argv.length > 2 ? process.argv.slice(2) : names
for (const name of selected) if (!names.includes(name)) throw new Error('Unknown demo ' + name)
const fps = 60

// Bundle fonts and scripts into memory so capture needs no network or server.
const bundle = await build({
  configFile: false, logLevel: 'error', root: here,
  define: { 'process.env.NODE_ENV': '"production"' },
  // Keep light-dark() native. The page chooses its color scheme at capture time.
  build: { write: false, cssTarget: 'chrome140', lib: { entry: path.join(here, 'capture.tsx'), name: 'Capture', formats: ['iife'] } },
})
const files = (Array.isArray(bundle) ? bundle : [bundle]).flatMap(item => 'output' in item ? item.output : [])
const script = files.find(file => file.type === 'chunk')
const style = files.find(file => file.type === 'asset' && file.fileName.endsWith('.css'))
if (!script || !style || style.type !== 'asset') throw new Error('Missing capture bundle')
const js = script.code
const css = style.source.toString() + `
  * { box-sizing: border-box; }
  html { color-scheme: light dark; }
  body { margin: 0; }
  .landing { min-height: 0; background: var(--l-bg); overflow: hidden; }
`

async function encode(args: string[]) {
  const proc = spawn('ffmpeg', ['-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
  const [code] = await once(proc, 'close')
  if (code !== 0) throw new Error('ffmpeg failed')
}

async function record(browser: Browser, name: string, width: number, theme: 'light' | 'dark') {
  const height = width === 720 ? 350 : 300
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme: theme })
  const dir = await mkdtemp(path.join(tmpdir(), 'zero-demo-'))
  const base = path.join(output, `${name}-${width}-${theme}`)
  const errors: string[] = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  try {
    await page.setContent('<!doctype html><html><body></body></html>')
    await page.addStyleTag({ content: css })
    await page.addScriptTag({ content: js })
    if (errors.length) throw new Error(errors.join('\n'))
    await page.evaluate(args => window.captureDemo(args.name, args.fps), { name, fps })
    await page.waitForSelector('.ss-stage:not([data-offscreen])')
    await page.evaluate(() => document.fonts.ready)
    const client = await page.context().newCDPSession(page)
    let last = ''
    for (let i = 0; ; i++) {
      if (errors.length) throw new Error(errors.join('\n'))
      if (i >= fps * 20) throw new Error(name + ' never finished')
      const frame = await page.evaluate(() => window.stepDemo())
      const file = path.join(dir, `frame-${i}.png`)
      if (frame.changed || !last) {
        const shot = await client.send('Page.captureScreenshot', {
          format: 'png', optimizeForSpeed: true, clip: { x: 0, y: 0, width, height, scale: 2 },
        })
        const png = Buffer.from(shot.data, 'base64')
        // Verify the PNG's IHDR. A device scale alone can still capture at 1x.
        if (png.readUInt32BE(16) !== width * 2 || png.readUInt32BE(20) !== height * 2) {
          throw new Error('Expected a double-resolution frame for ' + name)
        }
        await writeFile(file, png)
        last = file
      } else {
        await link(last, file)
      }
      if (frame.end) {
        await encode(['-i', file, '-c:v', 'libwebp', '-quality', '90', base + '.webp'])
        await encode([
          '-framerate', String(fps), '-i', path.join(dir, 'frame-%d.png'),
          '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
          '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
          '-c:v', 'libx264', '-crf', '14', '-preset', 'fast', '-threads', '3', '-movflags', '+faststart', '-an', base + '.mp4',
        ])
        console.log(path.basename(base), i + 1, 'frames')
        break
      }
    }
  } finally {
    await page.close()
    await rm(dir, { recursive: true, force: true })
  }
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch()
try {
  const tasks = selected.flatMap(name => [720, 358].flatMap(width =>
    (['light', 'dark'] satisfies Array<'light' | 'dark'>).map(theme => () => record(browser, name, width, theme))))
  const jobs = await Promise.allSettled(Array.from({ length: 6 }, async () => {
    for (let task = tasks.shift(); task; task = tasks.shift()) await task()
  }))
  for (const job of jobs) if (job.status === 'rejected') throw job.reason
} finally {
  await browser.close()
}
