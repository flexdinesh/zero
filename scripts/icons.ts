// Draws every app icon from one mark, one tile, and one palette per channel
// (decision 0225). Nothing it writes is edited by hand: change this file and
// run `mise run icons`. tests/icons.test.ts fails when a file is out of date.
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'

// The mark (decision 0108): `z` is the letter, `rails` the zero's sides. The
// 32 grid is for display sizes, the 16 grid for a bare mark at 24px and under.
export const MARK = {
  z: 'M4 2H28V8.5L14 23.5H28V30H4V23.5L18 8.5H4z',
  rails: 'M4 9.5H8V18.12L4 22.4zM28 22.5H24V13.88L28 9.6z',
}
export const SMALL_MARK = {
  z: 'M2 1H14V4L8 12H14V15H2V12L8 4H2z',
  rails: 'M2 5H4V8.45L2 11.12zM14 11H12V7.55L14 4.88z',
}
// The mark inside a 16px tile of its own, on whole pixels where it can be.
export const BADGE_MARK = {
  z: 'M3 2.5H13V5.5L7.5 11H13V13.5H3V10.5L8.5 5H3z',
  rails: 'M3 6H5V7.6L3 9.6zM13 10H11V8.4L13 6.4z',
}
export const BADGE_RADIUS = 3.5

// Apple's app icon shape: an 824 body inset 100 in a 1024 canvas.
const TILE = 'M383.41 100L640.59 100C722.19 100 763 103.9 806.92 113.89C854.88 131.34 892.66 169.12 910.11 217.08C920.1 261 924 301.81 924 383.41L924 640.59C924 722.19 920.1 763 910.11 806.92C892.66 854.88 854.88 892.66 806.92 910.11C763 920.1 722.19 924 640.59 924L383.41 924C301.81 924 261 920.1 217.08 910.11C169.12 892.66 131.34 854.88 113.89 806.92C103.9 763 100 722.19 100 640.59L100 383.41C100 301.81 103.9 261 113.89 217.08C131.34 169.12 169.12 131.34 217.08 113.89C261 103.9 301.81 100 383.41 100Z'
// DEV is drawn in the mark's language, never set in a font: 25.4 by 10.
const DEV = 'M0 0H5L8 3V7L5 10H0ZM2.5 2.5V7.5H4.1L5.5 6.1V3.9L4.1 2.5ZM9.2 0H16.2V2.5H11.7V3.8H15.4V6.2H11.7V7.5H16.2V10H9.2ZM17.4 0H20L21.4 6.2L22.8 0H25.4L22.7 10H20.1Z'

const GRAPHITE = '#2b2d33'

interface Channel {
  /** The install identity: the name of its icon directory. */
  id: 'zero' | 'zero-dev'
  name: string
  tile: string
  z: string
  rails: string
  /** The DEV band, left out at 32px and under. */
  band: boolean
}

export const CHANNELS: readonly Channel[] = [
  { id: 'zero', name: 'Zero', tile: GRAPHITE, z: '#ffffff', rails: '#ff6b4a', band: false },
  { id: 'zero-dev', name: 'Zero Dev', tile: '#c5ec3d', z: GRAPHITE, rails: '#5f7d00', band: true },
]

/** Linux icon theme sizes beside the 512px icon.png; the install scripts list them too. */
export const LINUX_SIZES = [16, 24, 32, 48, 64, 128, 256] as const

const svg = (viewBox: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>\n`

function mark(channel: Channel, x: number, y: number, scale: number): string {
  return `<g transform="translate(${x} ${y}) scale(${scale})"><path fill="${channel.z}" d="${MARK.z}"/><path fill="${channel.rails}" d="${MARK.rails}"/></g>`
}

function band(channel: Channel, top: number, x: number, y: number, scale: number): string {
  return `<rect y="${top}" width="1024" height="${1024 - top}" fill="${GRAPHITE}"/><path fill="${channel.tile}" fill-rule="evenodd" transform="translate(${x} ${y}) scale(${scale})" d="${DEV}"/>`
}

/** The rounded tile of macOS and Linux. `crop` drops its margin, for a manifest. */
function tile(channel: Channel, options: { small?: boolean; crop?: boolean } = {}): string {
  const viewBox = options.crop ? '100 100 824 824' : '0 0 1024 1024'
  const ground = `<rect width="1024" height="1024" fill="${channel.tile}"/>`
  const art = options.small ? mark(channel, 176, 176, 21)
    : channel.band ? mark(channel, 264, 182, 15.5) + band(channel, 744, 400.9, 787, 8.75)
      : mark(channel, 240, 240, 17)
  return svg(viewBox, `<clipPath id="tile"><path d="${TILE}"/></clipPath><g clip-path="url(#tile)">${ground}${art}</g>`)
}

/** Edge to edge: iOS cuts its own corners, and Android any shape around the middle. */
function bleed(channel: Channel, options: { maskable?: boolean } = {}): string {
  const ground = `<rect width="1024" height="1024" fill="${channel.tile}"/>`
  // A maskable icon keeps everything in the middle circle, 80% across.
  const art = options.maskable ? mark(channel, 256, 256, 16)
    : channel.band ? mark(channel, 217.6, 118, 18.4) + band(channel, 800, 372.3, 857, 11)
      : mark(channel, 192, 192, 20)
  return svg('0 0 1024 1024', ground + art)
}

function badge(channel: Channel): string {
  return svg('0 0 16 16', `<rect width="16" height="16" rx="${BADGE_RADIUS}" fill="${channel.tile}"/><path fill="${channel.z}" d="${BADGE_MARK.z}"/><path fill="${channel.rails}" d="${BADGE_MARK.rails}"/>`)
}

/** Stable's favicon: the bare mark, which follows the browser's light and dark. */
function bareMark(): string {
  const style = `.i{fill:${GRAPHITE}}.a{fill:#f2502e}@media (prefers-color-scheme:dark){.i{fill:#fff}.a{fill:#ff6b4a}}`
  return svg('0 0 16 16', `<style>${style}</style><path class="i" d="${SMALL_MARK.z}"/><path class="a" d="${SMALL_MARK.rails}"/>`)
}

const png = (source: string, size: number) =>
  Buffer.from(new Resvg(source, { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } }).render().asPng())

/** An .ico of PNGs. It cannot follow light and dark, so it always has a tile. */
function ico(source: string): Buffer {
  const images = [16, 32, 48].map((size) => ({ size, data: png(source, size) }))
  const header = Buffer.alloc(6 + 16 * images.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = header.length
  for (const [index, { size, data }] of images.entries()) {
    const entry = 6 + 16 * index
    header.writeUInt8(size, entry)
    header.writeUInt8(size, entry + 1)
    header.writeUInt16LE(1, entry + 4)
    header.writeUInt16LE(32, entry + 6)
    header.writeUInt32LE(data.length, entry + 8)
    header.writeUInt32LE(offset, entry + 12)
    offset += data.length
  }
  return Buffer.concat([header, ...images.map(({ data }) => data)])
}

/**
 * The entry types mygo writes. ic11 and ic12 are 16 and 32pt at 2x. Never add
 * the 1x ones (ic04, ic05): with them macOS 27 sets the small icon on its grey
 * plate. Without them a 1x display scales the large art down.
 */
function icns(large: string, small: string): Buffer {
  const entries: [type: string, source: string, size: number][] = [
    ['ic11', small, 32], ['ic12', small, 64], ['ic07', large, 128], ['ic13', large, 256],
    ['ic08', large, 256], ['ic14', large, 512], ['ic09', large, 512], ['ic10', large, 1024],
  ]
  const chunk = (type: string, data: Buffer) => {
    const header = Buffer.alloc(8)
    header.write(type, 0, 'ascii')
    header.writeUInt32BE(data.length + 8, 4)
    return Buffer.concat([header, data])
  }
  return chunk('icns', Buffer.concat(entries.map(([type, source, size]) => chunk(type, png(source, size)))))
}

/** Every generated file, by path from the repository root. */
export function icons(): Map<string, Buffer> {
  const files = new Map<string, Buffer>()
  for (const channel of CHANNELS) {
    const suffix = channel.band ? '-dev' : ''
    const large = tile(channel)
    const small = tile(channel, { small: true })
    const favicon = channel.band ? badge(channel) : bareMark()
    files.set(`docs/brand/tile${suffix}.svg`, Buffer.from(large))
    files.set(`docs/brand/tile${suffix}-small.svg`, Buffer.from(small))

    const desktop = 'apps/desktop/resources'
    files.set(`${desktop}/icon${suffix}.icns`, icns(large, small))
    files.set(`${desktop}/icon${suffix}.png`, png(large, 512))
    for (const size of LINUX_SIZES) files.set(`${desktop}/icons${suffix}/${size}.png`, png(size <= 32 ? small : large, size))

    const web = `apps/web/public/icons/${channel.id}`
    files.set(`${web}/favicon.svg`, Buffer.from(favicon))
    files.set(`${web}/favicon.ico`, ico(badge(channel)))
    files.set(`${web}/apple-touch-icon.png`, png(bleed(channel), 180))
    files.set(`${web}/icon-192.png`, png(tile(channel, { crop: true }), 192))
    files.set(`${web}/icon-512.png`, png(tile(channel, { crop: true }), 512))
    files.set(`${web}/icon-maskable-512.png`, png(bleed(channel, { maskable: true }), 512))
    // No start_url: a home screen icon opens the page it was made from.
    files.set(`${web}/manifest.webmanifest`, Buffer.from(JSON.stringify({
      name: channel.name,
      short_name: channel.name,
      display: 'browser',
      icons: [
        { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ],
    }, null, 2) + '\n'))

    if (channel.id === 'zero') {
      for (const name of ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png']) {
        const data = files.get(`${web}/${name}`)
        if (data) files.set(`apps/site/public/${name}`, data)
      }
    }
  }
  return files
}

if (import.meta.main) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  for (const [path, data] of icons()) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), data)
    console.log(path)
  }
}
