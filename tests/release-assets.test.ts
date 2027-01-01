import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { LINUX_SIZES } from '../scripts/icons.ts'

test('release verification checks the complete installer asset set before unpacking', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zero-release-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const manifest = join(dir, 'checksums.txt')
  const lines: string[] = []
  for (const os of ['linux', 'darwin']) {
    for (const arch of ['amd64', 'arm64']) {
      const suffix = os === 'linux' ? 'tar.gz' : 'zip'
      for (const name of [`zero_1.2.3_${os}_${arch}.tar.gz`, `zero-app_1.2.3_${os}_${arch}.${suffix}`]) {
        await writeFile(join(dir, name), name)
        lines.push(`${createHash('sha256').update(name).digest('hex')}  ${name}\n`)
      }
    }
  }
  function rejects(message: string) {
    const result = spawnSync('bash', ['scripts/release/verify.sh'], {
      env: { ...process.env, ZERO_RELEASE_OUT: dir, ZERO_RELEASE_VERSION: '1.2.3' },
      encoding: 'utf8',
    })
    assert.equal(result.status, 1, result.stderr)
    assert.ok(result.stderr.includes(message), result.stderr)
  }

  await writeFile(manifest, lines.slice(1).join(''))
  rejects('checksum manifest')
  await writeFile(manifest, lines.join('') + lines.join(''))
  rejects('checksum manifest')
  await writeFile(manifest, lines.join(''))
  const mac = join(dir, 'zero-app_1.2.3_darwin_arm64.zip')
  await appendFile(mac, 'tampered')
  rejects('checksum manifest')
  await rm(mac)
  rejects('set of release assets')
  await writeFile(mac, 'zero-app_1.2.3_darwin_arm64.zip')
  await writeFile(join(dir, '.extra'), '')
  rejects('set of release assets')
})

test('release verification requires the license and third-party notices in the CLI and desktop packages', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'zero-notices-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'assets')
  await mkdir(dir)
  const cli = 'zero_1.2.3_linux_amd64'
  const license = await readFile('LICENSE', 'utf8')
  const names = ['Go standard library and runtime go1.26', 'github.com/go-git/go-git/v5 v5', 'github.com/egoist/mygo v0', 'react 19', '@fontsource-variable/inter 5', 'px0', 'jsdiff']
  const icons = Object.fromEntries(LINUX_SIZES.map((size) => [`icons/${size}.png`, 'icon']))
  const notices = names.map((name) => `- ${name}: MIT [1]\n`).join('')

  // verify runs release:verify on a set whose linux/amd64 packages hold the
  // given files; the check fails there, before the others are read.
  async function rejects(message: string, cliFiles: Record<string, string>, desktopFiles: Record<string, string>) {
    const pack = async (archive: string, prefix: string, files: Record<string, string>) => {
      const staging = await mkdtemp(join(root, 'staging-'))
      await mkdir(join(staging, prefix), { recursive: true })
      for (const [name, text] of Object.entries(files)) {
        await mkdir(dirname(join(staging, prefix, name)), { recursive: true })
        await writeFile(join(staging, prefix, name), text)
      }
      assert.equal(spawnSync('tar', ['-czf', join(dir, archive), '-C', staging, prefix || '.']).status, 0)
    }
    await pack(`${cli}.tar.gz`, cli, { zero: '', 'README.md': 'readme', ...cliFiles })
    await pack('zero-app_1.2.3_linux_amd64.tar.gz', '', { 'zero-app': '', 'zero-app.png': 'icon', ...icons, 'zero-app.desktop': 'MimeType=x-scheme-handler/zero;\n', ...desktopFiles })
    const lines: string[] = []
    for (const os of ['linux', 'darwin']) {
      for (const arch of ['amd64', 'arm64']) {
        for (const name of [`zero_1.2.3_${os}_${arch}.tar.gz`, `zero-app_1.2.3_${os}_${arch}.${os === 'linux' ? 'tar.gz' : 'zip'}`]) {
          if (os !== 'linux' || arch !== 'amd64') await writeFile(join(dir, name), name)
          lines.push(`${createHash('sha256').update(await readFile(join(dir, name))).digest('hex')}  ${name}\n`)
        }
      }
    }
    await writeFile(join(dir, 'checksums.txt'), lines.join(''))
    const result = spawnSync('bash', ['scripts/release/verify.sh'], {
      env: { ...process.env, ZERO_RELEASE_OUT: dir, ZERO_RELEASE_VERSION: '1.2.3' },
      encoding: 'utf8',
    })
    assert.equal(result.status, 1, result.stderr)
    assert.ok(result.stderr.includes(message), result.stderr)
  }

  const complete = { LICENSE: license, 'THIRD_PARTY_NOTICES.txt': notices }
  await rejects(`different LICENSE: ${cli}`, { 'THIRD_PARTY_NOTICES.txt': notices }, complete)
  await rejects(`Missing THIRD_PARTY_NOTICES.txt: ${cli}`, { LICENSE: license }, complete)
  await rejects(`lacks github.com/egoist/mygo: ${cli}`, { ...complete, 'THIRD_PARTY_NOTICES.txt': notices.replace('mygo', 'other') }, complete)
  await rejects('Missing 16px Linux icon', complete, { ...complete, 'icons/16.png': '' })
  await rejects('different LICENSE: zero-app_1.2.3_linux_amd64', complete, {})
  await rejects('Missing THIRD_PARTY_NOTICES.txt: zero-app_1.2.3_linux_amd64', complete, { LICENSE: license })
})
