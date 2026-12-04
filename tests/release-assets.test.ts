import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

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
