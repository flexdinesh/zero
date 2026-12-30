import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

test('release summary names the outcome, commit, and full commit message', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'zero-release-summary-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
    }).trim()
  git('init', '--quiet')
  git('commit', '--quiet', '--allow-empty', '-m', 'feat: released change (#7)', '-m', '```\n* thanks @someone')
  const commit = git('rev-parse', 'HEAD')
  // The summary describes the dispatched commit, not whatever is checked out.
  git('commit', '--quiet', '--allow-empty', '-m', 'feat: later change')

  function summary(outcome: Record<string, string>) {
    return execFileSync('bash', [resolve('scripts/release/summary.sh')], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        TAG: 'v1.2.3',
        GITHUB_SHA: commit,
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'owner/repo',
        ...outcome,
      },
    })
  }

  const outcomes: [string, Record<string, string>][] = [
    ['## Released v1.2.3\n', { ALREADY_PUBLISHED: 'false', PUBLISH_RESULT: 'success', IMAGE_RESULT: 'success' }],
    ['## Released v1.2.3 without its container image\n', { ALREADY_PUBLISHED: 'false', PUBLISH_RESULT: 'success', IMAGE_RESULT: 'failure' }],
    ['## v1.2.3 was not released\n', { ALREADY_PUBLISHED: 'false', PUBLISH_RESULT: 'skipped', IMAGE_RESULT: 'skipped' }],
    ['## Nothing new released\n', { ALREADY_PUBLISHED: 'true', PUBLISH_RESULT: 'skipped', IMAGE_RESULT: 'skipped' }],
  ]
  for (const [heading, outcome] of outcomes) {
    const output = summary(outcome)
    assert.ok(output.startsWith(heading), output)
    assert.ok(output.includes(`[\`${commit}\`](https://github.com/owner/repo/commit/${commit})`), output)
    assert.ok(output.endsWith('\n\n    feat: released change (#7)\n    \n    ```\n    * thanks @someone\n'), output)
    assert.equal(output.includes('later change'), false)
  }
})
