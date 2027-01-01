import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Resvg } from '@resvg/resvg-js'
import { BADGE_MARK, BADGE_RADIUS, icons, LINUX_SIZES, MARK, SMALL_MARK } from '../scripts/icons.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const files = icons()

// pngsIn finds the PNGs of a .png, .ico, or .icns by their signature and end.
function pngsIn(data: Buffer): Buffer[] {
  const start = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const end = Buffer.from('IEND')
  const found: Buffer[] = []
  for (let at = data.indexOf(start); at !== -1; at = data.indexOf(start, at + 1)) {
    found.push(data.subarray(at, data.indexOf(end, at) + 8))
  }
  return found
}

function pixels(png: Buffer): { width: number; height: number; rgba: Buffer } {
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  const image = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><image width="${width}" height="${height}" href="data:image/png;base64,${png.toString('base64')}"/></svg>`
  return { width, height, rgba: new Resvg(image).render().pixels }
}

void test('every committed icon is what scripts/icons.ts draws (run `mise run icons`)', async () => {
  for (const [path, want] of files) {
    const got = await readFile(join(root, path))
    if (got.equals(want)) continue
    const [gotImages, wantImages] = [pngsIn(got), pngsIn(want)]
    assert.ok(wantImages.length > 0 && gotImages.length === wantImages.length, `${path} is out of date`)
    for (const [index, png] of wantImages.entries()) {
      const [a, b] = [pixels(gotImages[index] ?? png), pixels(png)]
      assert.deepEqual([a.width, a.height], [b.width, b.height], path)
      // Another processor may round an edge pixel differently.
      assert.ok(a.rgba.every((value, at) => Math.abs(value - (b.rgba[at] ?? 0)) <= 2), `${path} is out of date`)
    }
  }
})

void test('no icon is left behind that nothing draws', async () => {
  for (const directory of ['apps/web/public/icons', 'apps/desktop/resources/icons', 'apps/desktop/resources/icons-dev']) {
    for (const entry of await readdir(join(root, directory), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      const path = join(entry.parentPath, entry.name).slice(root.length)
      assert.ok(files.has(path), path)
    }
  }
})

void test('images are the size their place names', () => {
  const size = (path: string) => pixels(files.get(path) ?? assert.fail(path)).width
  for (const suffix of ['', '-dev']) {
    assert.equal(size(`apps/desktop/resources/icon${suffix}.png`), 512)
    for (const pixelSize of LINUX_SIZES) assert.equal(size(`apps/desktop/resources/icons${suffix}/${pixelSize}.png`), pixelSize)
  }
  for (const id of ['zero', 'zero-dev']) {
    const directory = `apps/web/public/icons/${id}`
    const manifest: unknown = JSON.parse((files.get(`${directory}/manifest.webmanifest`) ?? assert.fail()).toString())
    assert.ok(typeof manifest === 'object' && manifest !== null && 'icons' in manifest && Array.isArray(manifest.icons))
    for (const icon of manifest.icons) assert.equal(`${size(`${directory}/${icon.src}`)}x${size(`${directory}/${icon.src}`)}`, icon.sizes)
  }
})

void test('iOS and Android get opaque art with no corners of its own', () => {
  for (const id of ['zero', 'zero-dev']) {
    for (const name of ['apple-touch-icon.png', 'icon-maskable-512.png']) {
      const { rgba } = pixels(files.get(`apps/web/public/icons/${id}/${name}`) ?? assert.fail(name))
      for (let alpha = 3; alpha < rgba.length; alpha += 4) assert.equal(rgba[alpha], 255, `${id} ${name}`)
      // The ground reaches the corner: no frame around the tile.
      assert.deepEqual([...rgba.subarray(0, 3)], id === 'zero' ? [0x2b, 0x2d, 0x33] : [0xc5, 0xec, 0x3d])
    }
  }
})

void test('the app and install scripts use the same mark and sizes', async () => {
  const component = await readFile(join(root, 'apps/web/src/components/ui/brand-mark.tsx'), 'utf8')
  for (const path of [MARK, SMALL_MARK, BADGE_MARK].flatMap((mark) => [mark.z, mark.rails])) assert.ok(component.includes(path), path)
  assert.ok(component.includes(`radius: ${BADGE_RADIUS}`))
  for (const script of ['install.sh', 'install-dev.sh', 'uninstall.sh']) {
    assert.ok((await readFile(join(root, 'scripts', script), 'utf8')).includes(`DESKTOP_ICON_SIZES="${LINUX_SIZES.join(' ')}"`), script)
  }
})
