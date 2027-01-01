import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { access, chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { crc32 } from 'node:zlib'

// The install scripts (decisions 0073, 0079, 0134) run under /bin/sh with a
// fake HOME and stub uname, curl, wget, go, ditto, xdg-mime,
// update-desktop-database, pgrep, git, mise, jq, and docker first on PATH.
// Stubs log their arguments to STUB_LOG.

const repositoryRoot = process.cwd()
const scriptsDir = join(repositoryRoot, 'scripts')
const SYSTEM_PATH = '/usr/bin:/bin'

interface Sandbox {
  root: string
  home: string
  stubs: string
  log: string
  env: Record<string, string>
}

interface Result {
  code: number
  stdout: string
  stderr: string
}

const STUBS: Record<string, string[]> = {
  uname: [
    'case "$1" in',
    '  -s) echo "$STUB_UNAME_S" ;;',
    '  -m) echo "$STUB_UNAME_M" ;;',
    'esac',
  ],
  go: [
    'echo "go $*" >> "$STUB_LOG"',
    'if [ "$1" = env ]; then',
    '  case "$2" in',
    '    GOBIN) echo "" ;;',
    '    GOPATH) echo "$HOME/go" ;;',
    '  esac',
    'fi',
  ],
  // macOS only: extracts a release zip as Zero.app, or copies a
  // directory.
  ditto: [
    'echo "ditto $*" >> "$STUB_LOG"',
    'if [ "$1" = -x ]; then',
    '  /usr/bin/unzip -q "$3" -d "$4"',
    'else',
    '  cp -R "$1" "$2"',
    'fi',
  ],
  codesign: [
    'echo "codesign $*" >> "$STUB_LOG"',
    'for app do :; done',
    'case "$1" in',
    '  --display) case "${STUB_SIGNATURE:-adhoc}" in',
    '      unsigned) echo "$app: code object is not signed at all" >&2; exit 1 ;;',
    '      adhoc) echo "Signature=adhoc" >&2 ;;',
    '      developer) echo "Authority=Developer ID Application: Zero" >&2 ;;',
    '      *) echo "unreadable signature" >&2; exit 1 ;; esac ;;',
    '  --force) [ -z "${STUB_SIGN_FAIL:-}" ] || exit 1',
    '    mkdir -p "$app/Contents/_CodeSignature"',
    '    echo signed > "$app/Contents/_CodeSignature/CodeResources" ;;',
    '  --verify) [ -z "${STUB_VERIFY_FAIL:-}" ] ;;',
    '  *) exit 1 ;;',
    'esac',
  ],
  'xdg-mime': ['echo "xdg-mime $*" >> "$STUB_LOG"'],
  'update-desktop-database': ['echo "update-desktop-database $*" >> "$STUB_LOG"'],
  pgrep: ['for name do :; done', '[ "$name" != "${STUB_RUNNING_APP:-}" ] || exit 0', 'exit "${STUB_PGREP:-1}"'],
  ldconfig: ['echo "${STUB_LDCONFIG:-}"'],
  // Serves STUB_RELEASE_DIR/<last URL segment>; -w answers the latest redirect.
  curl: [
    'echo "curl $*" >> "$STUB_LOG"',
    'out=""; write=""; url=""',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -o) out="$2"; shift ;;',
    '    -w) write="$2"; shift ;;',
    '    --retry | --connect-timeout) shift ;;',
    '    -*) ;;',
    '    *) url="$1" ;;',
    '  esac',
    '  shift',
    'done',
    'if [ -n "$write" ]; then printf "%s" "$STUB_LATEST"; exit 0; fi',
    'case " ${STUB_CURL_MISSING:-} " in *" $url "*) exit 22 ;; esac',
    'file="$STUB_RELEASE_DIR/${url##*/}"',
    '[ -f "$file" ] || exit 22',
    'if [ -z "$out" ]; then cat "$file"; else cp "$file" "$out"; fi',
  ],
  wget: [
    'echo "wget $*" >> "$STUB_LOG"',
    'out=""; url=""; headers=""',
    'while [ $# -gt 0 ]; do',
    '  case "$1" in',
    '    -O) out="$2"; shift ;;',
    '    -S) headers=1 ;;',
    '    -*) ;;',
    '    *) url="$1" ;;',
    '  esac',
    '  shift',
    'done',
    'if [ -n "$headers" ]; then',
    '  echo "  HTTP/1.1 302 Found" >&2',
    '  echo "  Location: $STUB_LATEST" >&2',
    '  exit 8',
    'fi',
    'file="$STUB_RELEASE_DIR/${url##*/}"',
    '[ -f "$file" ] || exit 8',
    'if [ "$out" = - ]; then cat "$file"; else cp "$file" "$out"; fi',
  ],
  // origin has the branches in STUB_BRANCHES at STUB_SHA; STUB_FORK_SHA is a
  // commit GitHub serves that is on none of them. clone writes a mise.toml
  // with a dist task unless STUB_NO_DIST.
  git: [
    'echo "git $*" >> "$STUB_LOG"',
    'if [ "$1" = -C ]; then shift 2; fi',
    'if [ "$1" = -c ]; then shift 2; fi',
    'for last; do :; done',
    'case "$1" in',
    '  clone)',
    '    mkdir -p "$last"',
    '    if [ -z "${STUB_NO_DIST:-}" ]; then printf "[tasks.dist]\\n" > "$last/mise.toml"; else : > "$last/mise.toml"; fi ;;',
    '  show-ref)',
    '    case " ${STUB_BRANCHES:-main} " in *" ${last#refs/remotes/origin/} "*) exit 0 ;; esac',
    '    exit 1 ;;',
    '  rev-parse)',
    '    ref="$(printf "%s" "$last" | sed "s/\\^{commit}\\$//")"',
    '    case "$ref" in refs/remotes/origin/*) echo "$STUB_SHA"; exit 0 ;; esac',
    '    case "$STUB_SHA" in "$ref"*) echo "$STUB_SHA"; exit 0 ;; esac',
    '    case "$STUB_FORK_SHA" in "$ref"*) echo "$STUB_FORK_SHA"; exit 0 ;; esac',
    '    exit 1 ;;',
    '  for-each-ref)',
    '    if [ "$3" = "$STUB_SHA" ]; then echo "$STUB_SHA commit refs/remotes/origin/main"; fi ;;',
    'esac',
  ],
  // run dist copies STUB_RELEASE_DIR assets for ZERO_DIST_VERSION into
  // ZERO_DIST_OUT, as the ref's real task builds them.
  mise: [
    'echo "mise $* version=${ZERO_DIST_VERSION:-} trusted=${MISE_TRUSTED_CONFIG_PATHS:-} pwd=$(pwd)" >> "$STUB_LOG"',
    'if [ "$1 $2" = "run dist" ]; then',
    '  [ -z "${STUB_DIST_FAIL:-}" ] || exit 1',
    '  mkdir -p "$ZERO_DIST_OUT"',
    '  for file in "$STUB_RELEASE_DIR/"*"_${ZERO_DIST_VERSION}_"*; do',
    '    if [ -f "$file" ]; then cp "$file" "$ZERO_DIST_OUT/"; fi',
    '  done',
    'fi',
  ],
  jq: ['exit 0'],
  // Not running unless STUB_DOCKER=0; image ls prints STUB_DOCKER_IMAGES.
  docker: [
    'echo "docker $*" >> "$STUB_LOG"',
    'if [ "$1 $2" = "image ls" ]; then printf "%s" "${STUB_DOCKER_IMAGES:-}"; exit 0; fi',
    'exit "${STUB_DOCKER:-1}"',
  ],
}

const SHA = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b'
const FORK_SHA = 'f0e1d2c3b4a5968778695a4b3c2d1e0f0e1d2c3b'

// fakeZero answers --version, daemon status (STUB_DAEMON_STATUS, not running
// by default), and daemon stop: it logs the stop and prints STUB_DAEMON_STOP
// ("not running" by default), failing when STUB_DAEMON_STOP_FAIL is set.
function fakeZero(version: string): string {
  return [
    '#!/bin/sh',
    'case "$1 ${2:-}" in',
    `  "--version "*) echo "zero ${version}" ;;`,
    '  "daemon stop")',
    '    echo "daemon stop $0" >> "$STUB_LOG"',
    '    [ -z "${STUB_DAEMON_STOP_FAIL:-}" ] || exit 1',
    '    echo "${STUB_DAEMON_STOP:-not running}" ;;',
    '  "daemon "*) exit "${STUB_DAEMON_STATUS:-1}" ;;',
    'esac',
    '',
  ].join('\n')
}

async function writeExecutable(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  await chmod(path, 0o755)
}

async function createSandbox(
  registerCleanup: (cleanup: () => Promise<void>) => void,
  options: { homeName?: string; without?: string[] } = {},
): Promise<Sandbox> {
  const testRoot = join(repositoryRoot, '.scratch', 'test-tmp')
  await mkdir(testRoot, { recursive: true })
  const root = await mkdtemp(join(testRoot, 'zero-install-'))
  registerCleanup(async () => {
    await rm(root, { recursive: true, force: true })
  })
  const home = join(root, options.homeName ?? 'home')
  const stubs = join(root, 'stubs')
  await mkdir(home, { recursive: true })
  for (const [name, lines] of Object.entries(STUBS)) {
    if (options.without?.includes(name) === true) continue
    await writeExecutable(join(stubs, name), ['#!/bin/sh', ...lines, ''].join('\n'))
  }
  const log = join(root, 'stub.log')
  await writeFile(log, '')
  return {
    root,
    home,
    stubs,
    log,
    env: {
      HOME: home,
      PATH: `${stubs}:${join(home, '.local', 'bin')}:${SYSTEM_PATH}`,
      SHELL: '/bin/bash',
      STUB_LOG: log,
      STUB_CODESIGN: join(stubs, 'codesign'),
      STUB_UNAME_S: 'Linux',
      STUB_UNAME_M: 'x86_64',
      STUB_RELEASE_DIR: join(root, 'release'),
      STUB_LATEST: 'https://github.com/flexdinesh/zero/releases/tag/v0.1.7',
      STUB_SHA: SHA,
      STUB_FORK_SHA: FORK_SHA,
    },
  }
}

// writeChecksums writes checksums.txt over every release asset, as build.yml
// does with shasum -a 256.
async function writeChecksums(sandbox: Sandbox): Promise<void> {
  const release = sandbox.env.STUB_RELEASE_DIR ?? ''
  const lines: string[] = []
  for (const name of (await readdir(release)).sort()) {
    if (!/^zero(-app|-desktop)?_.*\.(tar\.gz|zip)$/.test(name)) continue
    lines.push(`${createHash('sha256').update(await readFile(join(release, name))).digest('hex')}  ${name}\n`)
  }
  await writeFile(join(release, 'checksums.txt'), lines.join(''))
}

// writeNotices writes the files every package carries (decision 0219).
async function writeNotices(directory: string): Promise<void> {
  for (const name of ['LICENSE', 'THIRD_PARTY_NOTICES.txt']) await writeFile(join(directory, name), name)
}

// createRelease writes a release's assets for <os>/<arch> (linux/amd64 by
// default), named for version (0.1.7 by default; install-dev.sh builds
// 0.0.0-dev.<branch>): the CLI archive and checksums.txt.
async function createRelease(
  sandbox: Sandbox,
  options: { arch?: string; os?: string; version?: string } = {},
): Promise<void> {
  const arch = options.arch ?? 'amd64'
  const os = options.os ?? 'linux'
  const version = options.version ?? '0.1.7'
  const release = sandbox.env.STUB_RELEASE_DIR ?? ''
  const profile = version.startsWith('0.0.0-dev.') ? 'zero-dev' : 'zero'
  const name = `${profile}_${version}_${os}_${arch}`
  await writeExecutable(join(release, name, 'zero'), fakeZero(`${version} (abc123)`))
  await writeNotices(join(release, name))
  await new Promise<void>((resolve, reject) => {
    execFile('tar', ['-czf', join(release, `${name}.tar.gz`), '-C', release, name], (error) => {
      if (error === null) resolve()
      else reject(error)
    })
  })
  await rm(join(release, name), { recursive: true })
  await writeChecksums(sandbox)
}

// Minimal stored ZIP writer, including Unix modes. Tests validate real ZIPs
// with the same unzip integrity/member checks used by the macOS installer.
function zipFiles(files: { name: string; content: string; mode?: number }[]): Buffer {
  const local: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const file of files) {
    const name = Buffer.from(file.name)
    const data = Buffer.from(file.content)
    const checksum = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt32LE(checksum, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(name.length, 26)
    local.push(header, name, data)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(0x0314, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt32LE(checksum, 16)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(name.length, 28)
    entry.writeUInt32LE(((file.mode ?? 0o100755) * 65536) >>> 0, 38)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, name)
    offset += header.length + name.length + data.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, directory, end])
}

// The icons beside the 512px one, as scripts/icons.ts draws them.
const ICON_SIZES = [16, 24, 32, 48, 64, 128, 256]

// createDesktopRelease writes the desktop app's assets for version: the Linux
// archive for arch (the app, its bundled zero, and its icon) and the
// darwin/arm64 zip, plus checksums.txt. legacy names them as releases before
// decision 0151 did: zero-desktop_* holding zero-desktop and zero-desktop.app.
async function createDesktopRelease(sandbox: Sandbox, options: { arch?: string; version?: string; legacy?: boolean; smallIcons?: boolean } = {}): Promise<void> {
  const arch = options.arch ?? 'amd64'
  const version = options.version ?? '0.1.7'
  const dev = version.startsWith('0.0.0-dev.')
  const slug = options.legacy === true ? 'zero-desktop' : dev ? 'zero-dev-app' : 'zero-app'
  const bundle = options.legacy === true ? 'zero-desktop' : dev ? 'Zero Dev' : 'Zero'
  const release = sandbox.env.STUB_RELEASE_DIR ?? ''
  const staging = join(release, 'desktop-staging')
  await writeExecutable(join(staging, slug), `#!/bin/sh\necho "${slug} ${version} abc123"\n`)
  await writeExecutable(join(staging, 'bin', 'zero'), fakeZero(`${version} (abc123)`))
  await writeFile(join(staging, `${slug}.png`), 'desktop png')
  // Releases before decision 0225 have only the large icon.
  if (options.legacy !== true && options.smallIcons !== false) {
    await mkdir(join(staging, 'icons'))
    for (const size of ICON_SIZES) await writeFile(join(staging, `icons/${size}.png`), `desktop png ${size}`)
  }
  await writeNotices(staging)
  await new Promise<void>((resolve, reject) => {
    execFile('tar', ['-czf', join(release, `${slug}_${version}_linux_${arch}.tar.gz`), '-C', staging, '.'], (error) => {
      if (error === null) resolve()
      else reject(error)
    })
  })
  await rm(staging, { recursive: true })
  await writeFile(join(release, `${slug}_${version}_darwin_arm64.zip`), zipFiles([
    { name: `${bundle}.app/Contents/MacOS/${bundle}`, content: '#!/bin/sh\nexit 1\n' },
    { name: `${bundle}.app/Contents/Resources/bin/zero`, content: fakeZero(version) },
    { name: `${bundle}.app/Contents/Resources/LICENSE`, content: 'LICENSE', mode: 0o100644 },
    { name: `${bundle}.app/Contents/Resources/THIRD_PARTY_NOTICES.txt`, content: 'THIRD_PARTY_NOTICES.txt', mode: 0o100644 },
  ]))
  await writeChecksums(sandbox)
}

// createFullRelease writes everything a default install downloads on Linux.
async function createFullRelease(sandbox: Sandbox, options: { arch?: string; version?: string; smallIcons?: boolean } = {}): Promise<void> {
  await createRelease(sandbox, options)
  await createDesktopRelease(sandbox, options)
}

async function run(script: string, sandbox: Sandbox, env: Record<string, string> = {}, args: string[] = []): Promise<Result> {
  let installer = join(scriptsDir, script)
  if (env.STUB_UNAME_S === 'Darwin') {
    // Isolate Applications and LaunchServices. Only this fixture substitutes
    // codesign. The distributed installer always uses the system executable.
    const fixture = (await readFile(installer, 'utf8'))
      .replace('apps=/Applications', 'apps="$HOME/Applications"')
      .replace('codesign=/usr/bin/codesign', 'codesign="$STUB_CODESIGN"')
      .replace(/^LSREGISTER=.*$/m, 'LSREGISTER="$HOME/unused-lsregister"')
    installer = join(sandbox.root, script)
    await writeFile(installer, fixture)
  }
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', [installer, ...args], {
      env: { ...sandbox.env, ...env },
      detached: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => { resolve({ code: code ?? 1, stdout, stderr }) })
    child.stdin.end()
  })
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function isExecutable(path: string): Promise<boolean> {
  return ((await stat(path)).mode & 0o111) !== 0
}

function assertOk(result: Result): void {
  assert.equal(result.code, 0, `exit ${result.code}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`)
}

// --- shared blocks ---

void test('shared blocks are identical in every script that carries them', async () => {
  const scripts = (await readdir(scriptsDir)).filter((name) => name.endsWith('.sh'))
  assert.ok(scripts.length >= 3)
  const blocks = new Map<string, Map<string, string>>()
  for (const script of scripts) {
    const text = await readFile(join(scriptsDir, script), 'utf8')
    const begins = [...text.matchAll(/^# shared:([a-z-]+):begin$/gm)].map((match) => match[1])
    const ends = [...text.matchAll(/^# shared:([a-z-]+):end$/gm)].map((match) => match[1])
    assert.deepEqual(ends, begins, `${script}: unbalanced shared markers`)
    assert.ok(begins.includes('base'), `${script} lacks the base block`)
    for (const match of text.matchAll(/^# shared:([a-z-]+):begin\n([\s\S]*?)^# shared:\1:end$/gm)) {
      const name = match[1] ?? ''
      const copies = blocks.get(name) ?? new Map<string, string>()
      copies.set(script, match[2] ?? '')
      blocks.set(name, copies)
    }
  }
  for (const [name, copies] of blocks) {
    const [first, ...rest] = [...copies]
    if (first === undefined) continue
    for (const [script, body] of rest) {
      assert.equal(body, first[1], `shared:${name} in ${script} differs from ${first[0]}`)
    }
  }
})

const CHANNELS = [
  { script: 'install.sh', version: '0.1.7', cliOnly: true, profile: 'zero', appName: 'Zero' },
  { script: 'install-dev.sh', version: '0.0.0-dev.main', cliOnly: false, profile: 'zero-dev', appName: 'Zero Dev' },
]
const CLI_ONLY = ['--cli-only']
const cliPath = (sandbox: Sandbox, name = 'zero') => join(sandbox.home, '.local', 'bin', name)
const recordPath = (sandbox: Sandbox, profile = 'zero') => join(sandbox.home, '.config', profile, 'install.tsv')

async function entryExists(path: string): Promise<boolean> {
  try { await lstat(path); return true } catch { return false }
}

// --- cut-off downloads ---

// cuts are the lengths a download can stop at: every byte of the unindented
// lines, where a cut can leave a whole command, and a sample of the rest, where
// the open function already stops it. The last byte is the newline after the
// closing brace, so the longest cut lacks that brace.
function cuts(text: string): number[] {
  const lengths: number[] = []
  let start = 0
  for (const [index, line] of text.split('\n').entries()) {
    const end = start + line.length
    if (/^[^\s#]/.test(line)) for (let length = start + 1; length <= end; length++) lengths.push(length)
    else if (index % 8 === 0) lengths.push(end)
    start = end + 1
  }
  return lengths.filter((length) => length <= text.length - 2)
}

// pipeTo runs text the way curl | sh does.
async function pipeTo(sandbox: Sandbox, text: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('/bin/sh', ['-s', '--', ...args], { env: sandbox.env, stdio: ['pipe', 'ignore', 'ignore'], detached: true })
    child.on('error', reject)
    child.on('close', () => { resolve() })
    // sh may stop reading at a syntax error.
    child.stdin.on('error', () => undefined)
    child.stdin.end(text, 'latin1')
  })
}

async function tree(directory: string): Promise<string[]> {
  const entries: string[] = []
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    entries.push(entry.isFile() ? `${path} ${createHash('sha256').update(await readFile(path)).digest('hex')}` : path)
  }
  return entries.sort()
}

for (const { script, args, profile } of [
  { script: 'install.sh', args: ['--cli-only'], profile: 'zero' },
  { script: 'install-dev.sh', args: [], profile: 'zero-dev' },
  { script: 'uninstall.sh', args: [], profile: 'zero' },
]) {
  void test(`${script} cut off at any byte changes nothing`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    if (profile === 'zero') await createFullRelease(sandbox)
    else await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
    // An uninstall has something to lose only after an install.
    if (script === 'uninstall.sh') {
      assertOk(await run('install.sh', sandbox))
      await writeFile(sandbox.log, '')
    }
    const before = await tree(sandbox.home)
    const text = await readFile(join(scriptsDir, script), 'latin1')
    const lengths = cuts(text)
    assert.ok(lengths.length > 1000)
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let length = lengths.pop(); length !== undefined; length = lengths.pop()) {
        await pipeTo(sandbox, text.slice(0, length), args)
      }
    }))
    assert.equal(await readFile(sandbox.log, 'utf8'), '', 'a cut-off script ran a command')
    assert.deepEqual(await tree(sandbox.home), before)

    // The same pipe with the whole script does its work.
    await pipeTo(sandbox, text, args)
    assert.notDeepEqual(await tree(sandbox.home), before)
  })
}

// util-linux script creates a real controlling PTY. The installer is delivered
// by curl | sh, so confirmation must read /dev/tty instead of script stdin.
async function runPipedPTY(sandbox: Sandbox, script: string, answer: string, args: string[] = []): Promise<Result> {
  await mkdir(sandbox.env.STUB_RELEASE_DIR ?? '', { recursive: true })
  await writeFile(join(sandbox.env.STUB_RELEASE_DIR ?? '', 'installer'), await readFile(join(scriptsDir, script)))
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/script', ['-q', '-e', '-c', `curl https://fixture/installer | sh -s -- ${args.join(' ')}`, '/dev/null'], {
      env: sandbox.env,
      detached: true,
    })
    let stdout = ''
    let stderr = ''
    let answered = false
    const timeout = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`PTY timeout: ${stdout}\n${stderr}`)) }, 15_000)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
      if (!answered && stdout.includes('[y/N]')) {
        answered = true
        child.stdin.write(answer)
      }
    })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timeout)
      resolve({ code: code ?? 1, stdout, stderr })
    })
  })
}

for (const { script, version, cliOnly, profile, appName } of CHANNELS) {
  const slug = `${profile}-app`
  const fallback = `${profile}-cli`

  void test(`${script}: installs both components, records ownership, keeps canonical identity`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t), { homeName: 'home 50%' })
    await createFullRelease(sandbox, { version })
    const state = join(sandbox.home, `.local/share/${slug}/localstorage/page.localstorage`)
    await writeExecutable(state, 'tabs')
    assertOk(await run(script, sandbox, {}, ['--name', 'my-zero']))
    const app = join(sandbox.home, `.local/share/${slug}/app`)
    assert.ok(await isExecutable(cliPath(sandbox, 'my-zero')))
    assert.equal(await exists(cliPath(sandbox, profile)), false)
    assert.ok(await isExecutable(join(app, 'bin/zero')))
    assert.equal(await readFile(state, 'utf8'), 'tabs')
    const entry = await readFile(join(sandbox.home, `.local/share/applications/${slug}.desktop`), 'utf8')
    assert.ok(entry.includes(`\nName=${appName}\n`), entry)
    assert.ok(entry.includes(`\nMimeType=x-scheme-handler/${profile};\n`), entry)
    assert.ok(entry.includes(`\nIcon=${slug}\n`), entry)
    assert.ok(entry.includes(`Exec="${app.replaceAll('%', '%%')}/${slug}" %U`), entry)
    assert.ok(await exists(join(sandbox.home, `.local/share/icons/hicolor/512x512/apps/${slug}.png`)))
    // No PATH launcher: bare zero opens the app.
    for (const name of [slug, 'zero-desktop']) assert.equal(await entryExists(cliPath(sandbox, name)), false, name)
    const record = await readFile(recordPath(sandbox, profile), 'utf8')
    assert.match(record, /^zero-install-v1\nname\tmy-zero\n/)
    for (const role of ['cli', 'app', 'entry', 'icon']) assert.ok(record.includes(`\n${role}\t`), role)
    assert.doesNotMatch(record, /\nlink\t|zero-desktop/)
    assert.equal((await stat(recordPath(sandbox, profile))).mode & 0o777, 0o600)
    const output = await run(script, sandbox, {}, cliOnly ? CLI_ONLY : [])
    assertOk(output)
    assert.match(output.stdout, /updated .*my-zero/)
    assert.match(output.stdout, /my-zero \./)
  })

  void test(`${script}: every occupied destination type collides without executing it`, async (t) => {
    for (const type of ['executable', 'file', 'directory', 'symlink', 'dangling']) {
      const sandbox = await createSandbox(t.after.bind(t))
      await createFullRelease(sandbox, { version })
      const target = cliPath(sandbox, profile)
      await mkdir(dirname(target), { recursive: true })
      if (type === 'directory') await mkdir(target)
      else if (type === 'symlink' || type === 'dangling') {
        const referent = join(sandbox.root, 'referent')
        if (type === 'symlink') await writeExecutable(referent, 'exit 1')
        await symlink(referent, target)
      } else {
        await writeFile(target, '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
        if (type === 'executable') await chmod(target, 0o755)
      }
      const before = await lstat(target)
      const result = await run(script, sandbox)
      assert.notEqual(result.code, 0, type)
      assert.match(result.stdout, /collision:/)
      assert.ok(result.stderr.includes(`scripts/${script} | sh -s -- --name ${fallback}`), result.stderr)
      assert.match(result.stderr, /confirmation requires a terminal/)
      assert.equal((await lstat(target)).ino, before.ino, type)
      assert.equal(await exists(join(sandbox.home, '.local/share')), false)
      assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED|releases\/download/)
    }
  })

  void test(`${script}: detects executable copies anywhere on PATH, including relative and empty entries`, async (t) => {
    for (const position of ['before', 'after', 'relative']) {
      const sandbox = await createSandbox(t.after.bind(t))
      await createFullRelease(sandbox, { version })
      const unrelated = join(sandbox.root, 'other')
      await writeExecutable(join(unrelated, profile), '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
      const path = position === 'before'
        ? `${sandbox.stubs}:${unrelated}:${dirname(cliPath(sandbox, profile))}:${SYSTEM_PATH}`
        : position === 'after'
          ? `${sandbox.env.PATH}:${unrelated}`
          : `${sandbox.env.PATH}:${unrelated.slice(repositoryRoot.length + 1)}:`
      const result = await run(script, sandbox, { PATH: path })
      assert.notEqual(result.code, 0)
      assert.ok(result.stdout.includes(`other/${profile}`), result.stdout)
      assert.equal(await exists(cliPath(sandbox, profile)), false)
      assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED/)
    }
  })

  void test(`${script}: piped PTY accepts only explicit yes; decline and EOF leave both components alone`, async (t) => {
    for (const answer of ['y\n', 'yes\n', 'n\n', '\n', '\x04']) {
      const sandbox = await createSandbox(t.after.bind(t))
      await createFullRelease(sandbox, { version })
      await writeExecutable(cliPath(sandbox, profile), '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
      const result = await runPipedPTY(sandbox, script, answer)
      assert.ok(result.stdout.includes(`Install as ${fallback} instead? [y/N]`), result.stdout)
      if (answer.startsWith('y')) {
        assertOk(result)
        assert.ok(await isExecutable(cliPath(sandbox, fallback)))
        assert.ok(result.stdout.includes(`${fallback} .`), result.stdout)
      } else {
        assert.notEqual(result.code, 0)
        assert.ok(result.stdout.includes(`--name ${fallback}`), result.stdout)
        assert.equal(await exists(cliPath(sandbox, fallback)), false)
        assert.equal(await exists(join(sandbox.home, '.local/share')), false)
      }
      assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED/)
    }
  })

  void test(`${script}: both occupied names stop without prompting; explicit names never overwrite`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version })
    await writeExecutable(cliPath(sandbox, profile), 'zero stranger')
    await mkdir(cliPath(sandbox, fallback))
    const result = await runPipedPTY(sandbox, script, 'y\n')
    assert.notEqual(result.code, 0)
    assert.doesNotMatch(result.stdout, /\[y\/N\]/)
    assert.match(result.stdout, /--name NAME/)
    const explicit = await run(script, sandbox, {}, ['--name', profile])
    assert.notEqual(explicit.code, 0)
    assert.ok(explicit.stderr.includes(`explicit name ${profile} is occupied`), explicit.stderr)
    assert.equal(await readFile(cliPath(sandbox, profile), 'utf8'), 'zero stranger')
    assertOk(await run(script, sandbox, {}, ['--name', 'zero-custom']))
  })

  void test(`${script}: every icon size is installed, owned, and removed`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version })
    const icon = (size: number) => join(sandbox.home, `.local/share/icons/hicolor/${size}x${size}/apps/${slug}.png`)
    assertOk(await run(script, sandbox))
    const record = await readFile(recordPath(sandbox, profile), 'utf8')
    for (const size of ICON_SIZES) {
      assert.equal(await readFile(icon(size), 'utf8'), `desktop png ${size}`)
      assert.ok(record.includes(`\nicon-${size}\t${icon(size)}\t`), String(size))
    }
    // A release without them retires the ones an earlier install left.
    await createFullRelease(sandbox, { version, smallIcons: false })
    assertOk(await run(script, sandbox))
    for (const size of ICON_SIZES) assert.equal(await exists(icon(size)), false, String(size))
    assert.ok(await exists(icon(512)))

    await createFullRelease(sandbox, { version })
    assertOk(await run(script, sandbox))
    assertOk(await run('uninstall.sh', sandbox, {}, profile === 'zero-dev' ? ['--dev'] : []))
    for (const size of [...ICON_SIZES, 512]) assert.equal(await exists(icon(size)), false, String(size))
  })

  void test(`${script}: validates custom basenames and options before downloads`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    const invalid = [['--name'], ['--name', '../zero'], ['--name', '/tmp/zero'], ['--name', '-zero'], ['--name', 'white space'], ['--name', ''], ['--name', 'zero-desktop'], ['--name', 'zero-app'], ['--wrong']]
    if (!cliOnly) invalid.push(['--cli-only'], ['--ref'], ['--ref', ''], ['--ref', '-x'], ['--ref', 'HEAD'])
    for (const args of invalid) {
      assert.notEqual((await run(script, sandbox, {}, args)).code, 0, JSON.stringify(args))
    }
    assert.equal(await readFile(sandbox.log, 'utf8'), '')
    assert.deepEqual(await readdir(sandbox.home), [])
  })

  void test(`${script}: desktop destination collisions preflight before either install`, async (t) => {
    for (const relative of [`.local/share/${slug}/app`, `.local/share/applications/${slug}.desktop`, `.local/share/icons/hicolor/512x512/apps/${slug}.png`, `.local/share/icons/hicolor/16x16/apps/${slug}.png`]) {
      const sandbox = await createSandbox(t.after.bind(t))
      await createFullRelease(sandbox, { version })
      const path = join(sandbox.home, relative)
      await writeExecutable(path, 'stranger')
      const result = await run(script, sandbox)
      assert.notEqual(result.code, 0)
      assert.ok(result.stderr.includes(`collision: ${path}`), result.stderr)
      assert.equal(await exists(cliPath(sandbox, profile)), false)
      assert.equal(await readFile(path, 'utf8'), 'stranger')
      assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /releases\/download/)
    }
  })

  if (cliOnly) void test(`${script}: cli-only skips desktop checks and downloads; preserves its record`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version })
    assertOk(await run(script, sandbox))
    const before = (await readFile(recordPath(sandbox, profile), 'utf8')).split('\n').filter((line) => /^(app|entry|icon)\t/.test(line))
    assertOk(await run(script, sandbox, { STUB_PGREP: '0' }, CLI_ONLY))
    const after = (await readFile(recordPath(sandbox, profile), 'utf8')).split('\n').filter((line) => /^(app|entry|icon)\t/.test(line))
    assert.deepEqual(after, before)
  })

  void test(`${script}: missing or malformed assets leave existing owned installations unchanged`, async (t) => {
    for (const failure of ['cli-missing', 'desktop-missing', 'cli-corrupt', 'desktop-corrupt', 'desktop-incomplete']) {
      const sandbox = await createSandbox(t.after.bind(t))
      await createFullRelease(sandbox, { version })
      assertOk(await run(script, sandbox))
      const record = await readFile(recordPath(sandbox, profile), 'utf8')
      const cli = await readFile(cliPath(sandbox, profile), 'utf8')
      const release = sandbox.env.STUB_RELEASE_DIR ?? ''
      const cliArchive = join(release, `${profile}_${version}_linux_amd64.tar.gz`)
      const desktopArchive = join(release, `${slug}_${version}_linux_amd64.tar.gz`)
      if (failure === 'cli-missing') await rm(cliArchive)
      else if (failure === 'desktop-missing') await rm(desktopArchive)
      else if (failure === 'cli-corrupt') await writeFile(cliArchive, 'bad')
      else if (failure === 'desktop-corrupt') await writeFile(desktopArchive, 'bad')
      else {
        const empty = join(release, 'empty')
        await mkdir(empty)
        await new Promise<void>((resolve, reject) => {
          execFile('tar', ['-czf', desktopArchive, '-C', empty, '.'], (error) => error === null ? resolve() : reject(error))
        })
      }
      // Correct checksums: the archive checks themselves must reject it.
      await writeChecksums(sandbox)
      const result = await run(script, sandbox, {}, ['--name', 'new-zero'])
      assert.notEqual(result.code, 0, failure)
      assert.equal(await readFile(recordPath(sandbox, profile), 'utf8'), record)
      assert.equal(await readFile(cliPath(sandbox, profile), 'utf8'), cli)
      assert.equal(await exists(cliPath(sandbox, 'new-zero')), false)
    }
  })
}

void test('renaming and uninstalling stable preserves the dev installation and unrelated commands', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
  assertOk(await run('install.sh', sandbox, {}, ['--name', 'zero-cli']))
  assertOk(await run('install-dev.sh', sandbox))
  assert.match(await readFile(cliPath(sandbox, 'zero-cli'), 'utf8'), /0.1.7/)
  assert.match(await readFile(cliPath(sandbox, 'zero-dev'), 'utf8'), /0.0.0-dev.main/)
  assertOk(await run('install.sh', sandbox, {}, ['--name', 'another-zero']))
  assert.equal(await entryExists(cliPath(sandbox, 'zero-cli')), false)
  assert.equal(await exists(cliPath(sandbox)), false)
  assert.match(await readFile(cliPath(sandbox, 'another-zero'), 'utf8'), /0.1.7/)
  const roots = join(sandbox.home, '.config/zero/roots.json')
  await writeFile(roots, '[]')
  const srcz = cliPath(sandbox, 'srcz')
  const stranger = cliPath(sandbox)
  const malicious = '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n'
  await writeExecutable(srcz, malicious)
  await writeExecutable(stranger, malicious)
  await writeExecutable(join(sandbox.home, 'go/bin/zero'), malicious)
  const result = await run('uninstall.sh', sandbox)
  assertOk(result)
  assert.equal(await exists(cliPath(sandbox, 'another-zero')), false)
  assert.equal(await exists(join(sandbox.home, '.local/share/zero-app/app')), false)
  assert.equal(await exists(join(sandbox.home, '.local/share/applications/zero-app.desktop')), false)
  assert.equal(await exists(recordPath(sandbox)), false)
  for (const path of [srcz, stranger, join(sandbox.home, 'go/bin/zero')]) assert.equal(await readFile(path, 'utf8'), malicious)
  assert.equal(await readFile(roots, 'utf8'), '[]')
  assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED/)
})

void test('modified CLI and app are preserved on update and uninstall; name switch leaves modified old command', async (t) => {
  for (const modified of ['cli', 'app', 'entry', 'icon']) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox)
    assertOk(await run('install.sh', sandbox))
    const app = join(sandbox.home, '.local/share/zero-app/app')
    const path = modified === 'cli' ? cliPath(sandbox)
      : modified === 'app' ? join(app, 'bin/zero')
        : modified === 'entry' ? join(sandbox.home, '.local/share/applications/zero-app.desktop')
          : join(sandbox.home, '.local/share/icons/hicolor/512x512/apps/zero-app.png')
    await writeExecutable(path, '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
    const update = await run('install.sh', sandbox)
    assert.notEqual(update.code, 0, modified)
    assert.match(update.stdout + update.stderr, /collision:/)
    if (modified === 'cli') {
      const rename = await run('install.sh', sandbox, {}, ['--name', 'zero-other'])
      assertOk(rename)
      assert.match(rename.stdout, /kept .*zero: ownership changed/)
    }
    const result = await run('uninstall.sh', sandbox)
    assertOk(result)
    assert.ok(await entryExists(path), modified)
    assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED/)
  }
})

void test('ownership record is parsed only as data; symlink records rejected', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  await mkdir(dirname(recordPath(sandbox)), { recursive: true })
  await writeFile(recordPath(sandbox), 'touch "$HOME/EXECUTED"\n')
  assert.notEqual((await run('install.sh', sandbox)).code, 0)
  assert.notEqual((await run('uninstall.sh', sandbox)).code, 0)
  assert.equal(await exists(join(sandbox.home, 'EXECUTED')), false)
  await rm(recordPath(sandbox))
  await symlink(join(sandbox.root, 'absent'), recordPath(sandbox))
  assert.notEqual((await run('install.sh', sandbox)).code, 0)
  assert.equal(await exists(cliPath(sandbox)), false)
})

void test('unmanaged zero and srcz installations are neither executed nor deleted', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  for (const name of ['zero', 'srcz', 'zero-desktop']) await writeExecutable(cliPath(sandbox, name), '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
  const app = join(sandbox.home, '.local/share/zero-desktop/app/bin/zero')
  await writeExecutable(app, '#!/bin/sh\necho EXECUTED >> "$STUB_LOG"\n')
  const result = await run('uninstall.sh', sandbox)
  assertOk(result)
  assert.match(result.stdout, /nothing to remove/)
  for (const name of ['zero', 'srcz', 'zero-desktop']) assert.ok(await exists(cliPath(sandbox, name)))
  assert.ok(await exists(app))
  assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /EXECUTED/)
})

void test('running managed daemon or desktop stops uninstall; cli-only still updates', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  assertOk(await run('install.sh', sandbox))
  const daemon = await run('uninstall.sh', sandbox, { STUB_DAEMON_STATUS: '0' })
  assert.notEqual(daemon.code, 0)
  assert.match(daemon.stderr, /zero daemon stop/)
  const desktop = await run('uninstall.sh', sandbox, { STUB_PGREP: '0' })
  assert.notEqual(desktop.code, 0)
  assert.match(desktop.stderr, /Zero app is running/)
  const install = await run('install.sh', sandbox, { STUB_PGREP: '0' })
  assert.notEqual(install.code, 0)
  assertOk(await run('install.sh', sandbox, { STUB_PGREP: '0' }, CLI_ONLY))
})

// A daemon serves the build that started it, so installs stop it with the CLI
// they installed, unless the desktop app would start it again (decision 0136).
for (const { script, version, cliOnly, profile } of CHANNELS) {
  void test(`${script}: stops a running daemon with the installed CLI; a failed stop or running app only warns`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version })
    const stopped = await run(script, sandbox, { STUB_DAEMON_STOP: 'stopped' }, ['--name', 'zero-new'])
    assertOk(stopped)
    assert.ok(stopped.stdout.includes(`stopped the running ${profile} daemon; the next zero-new starts this build`), stopped.stdout)
    assert.match(await readFile(sandbox.log, 'utf8'), new RegExp(`daemon stop ${cliPath(sandbox, 'zero-new')}\n`))

    const idle = await run(script, sandbox)
    assertOk(idle)
    assert.doesNotMatch(idle.stdout + idle.stderr, /daemon/)

    // Later runs keep the remembered name.
    const failed = await run(script, sandbox, { STUB_DAEMON_STOP_FAIL: '1' })
    assertOk(failed)
    assert.ok(failed.stdout.includes(`could not stop the running ${profile} daemon; run 'zero-new daemon stop'`), failed.stdout)
    assert.match(await readFile(cliPath(sandbox, 'zero-new'), 'utf8'), new RegExp(version.replaceAll('.', '\\.')))

    // Only --cli-only installs while the app runs; install-dev.sh refuses.
    await writeFile(sandbox.log, '')
    const app = await run(script, sandbox, { STUB_PGREP: '0', STUB_DAEMON_STOP: 'stopped' }, cliOnly ? CLI_ONLY : [])
    if (cliOnly) {
      assertOk(app)
      assert.match(app.stdout, /Zero app is running, so its daemon keeps the old build; quit the app, then run 'zero-new daemon stop'/)
    } else {
      assert.notEqual(app.code, 0)
      assert.match(app.stderr, /Zero Dev app is running/)
    }
    assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /daemon stop/)
  })
}

void test('bin-directory preference and shell PATH instructions survive collision safety', async (t) => {
  for (const shell of ['fish', 'zsh', 'bash', 'dash']) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createRelease(sandbox)
    const result = await run('install.sh', sandbox, { PATH: `${sandbox.stubs}:${SYSTEM_PATH}`, SHELL: `/bin/${shell}` }, CLI_ONLY)
    assertOk(result)
    assert.equal(result.stdout.match(/not on PATH/g)?.length, 1)
    assert.match(result.stdout, shell === 'fish' ? /fish_add_path/ : /export PATH=/)
    assert.deepEqual((await readdir(sandbox.home)).sort(), ['.config', '.local'])
  }
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  assertOk(await run('install.sh', sandbox, { PATH: `${sandbox.stubs}:${join(sandbox.home, 'bin')}:${SYSTEM_PATH}` }))
  assert.ok(await exists(join(sandbox.home, 'bin/zero')))
  assert.equal(await entryExists(join(sandbox.home, 'bin/zero-desktop')), false)
})

void test('platform support and missing latest release fail without installing', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  const unsupported: Record<string, string>[] = [{ STUB_UNAME_S: 'Windows' }, { STUB_UNAME_M: 'i686' }, { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'x86_64' }]
  for (const env of unsupported) {
    assert.notEqual((await run('install-dev.sh', sandbox, env)).code, 0)
  }
  const result = await run('install.sh', sandbox, { STUB_LATEST: '' })
  assert.notEqual(result.code, 0)
  assert.match(result.stderr, /could not find the latest zero release/)
  assert.deepEqual(await readdir(sandbox.home), [])
})

void test('macOS uses canonical config and application identity with alternate CLI naming', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox, { os: 'darwin', arch: 'arm64' })
  await createDesktopRelease(sandbox)
  const apps = join(sandbox.home, 'Applications')
  const env = { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'arm64' }
  assertOk(await run('install.sh', sandbox, env, ['--name', 'zero-cli']))
  const record = join(sandbox.home, 'Library/Application Support/zero/install.tsv')
  assert.match(await readFile(record, 'utf8'), /name\tzero-cli/)
  assert.ok(await exists(join(apps, 'Zero.app/Contents/Resources/bin/zero')))
  assertOk(await run('uninstall.sh', sandbox, env))
  assert.equal(await exists(join(apps, 'Zero.app')), false)
})

void test('PATH nonexecutables are ignored; unmanaged byte-identical executable copies still collide', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox)
  const other = join(sandbox.root, 'other')
  await mkdir(other)
  await writeFile(join(other, 'zero'), 'not executable')
  const env = { PATH: `${sandbox.env.PATH}:${other}` }
  assertOk(await run('install.sh', sandbox, env, CLI_ONLY))
  await writeExecutable(join(other, 'zero'), await readFile(cliPath(sandbox), 'utf8'))
  const result = await run('install.sh', sandbox, env, CLI_ONLY)
  assert.notEqual(result.code, 0)
  assert.match(result.stdout, /other\/zero/)
})

void test('absolute/relative XDG paths and shared data/config preserve user state', async (t) => {
  for (const absolute of [true, false]) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox)
    const xdg = join(sandbox.root, 'xdg')
    const env = { XDG_DATA_HOME: absolute ? xdg : 'relative', XDG_CONFIG_HOME: absolute ? xdg : 'relative' }
    const config = absolute ? join(xdg, 'zero') : join(sandbox.home, '.config/zero')
    const data = absolute ? xdg : join(sandbox.home, '.local/share')
    const state = join(data, 'zero-app/localstorage/page.localstorage')
    await writeExecutable(state, 'tabs')
    assertOk(await run('install.sh', sandbox, env))
    assert.ok(await exists(join(config, 'install.tsv')))
    assertOk(await run('uninstall.sh', sandbox, env))
    assert.equal(await readFile(state, 'utf8'), 'tabs')
  }
})

void test('symlinked bin-directory aliases still identify the same managed installation', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox)
  const real = join(sandbox.root, 'actual-bin')
  await mkdir(real)
  await mkdir(dirname(cliPath(sandbox)), { recursive: true })
  await rm(dirname(cliPath(sandbox)), { recursive: true })
  await symlink(real, dirname(cliPath(sandbox)))
  assertOk(await run('install.sh', sandbox, {}, CLI_ONLY))
  assertOk(await run('install.sh', sandbox, {}, CLI_ONLY))
  assertOk(await run('uninstall.sh', sandbox))
  assert.equal(await exists(join(real, 'zero')), false)
})

void test('configuration collisions fail before installation destinations change', async (t) => {
  for (const kind of ['file', 'symlink']) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox)
    const config = dirname(recordPath(sandbox))
    await mkdir(dirname(config), { recursive: true })
    if (kind === 'file') await writeFile(config, 'unrelated')
    else await symlink(join(sandbox.root, 'elsewhere'), config)
    assert.notEqual((await run('install.sh', sandbox)).code, 0)
    assert.equal(await exists(cliPath(sandbox)), false)
    assert.equal(await exists(join(sandbox.home, '.local/share')), false)
  }
})

void test('uninstall checks a verified bundled daemon when the exposed CLI is missing', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  assertOk(await run('install.sh', sandbox))
  await rm(cliPath(sandbox))
  const result = await run('uninstall.sh', sandbox, { STUB_DAEMON_STATUS: '0' })
  assert.notEqual(result.code, 0)
  assert.match(result.stderr, /app\/bin\/zero daemon stop/)
  assert.ok(await exists(recordPath(sandbox)))
})

void test('unsafe tar and ZIP members fail before installing either component', async (t) => {
  for (const format of ['tar-link', 'tar-parent', 'zip-link', 'zip-parent']) {
    const sandbox = await createSandbox(t.after.bind(t))
    const darwin = format.startsWith('zip')
    await createRelease(sandbox, darwin ? { os: 'darwin', arch: 'arm64' } : {})
    await createDesktopRelease(sandbox)
    const release = sandbox.env.STUB_RELEASE_DIR ?? ''
    if (darwin) {
      await writeFile(join(release, 'zero-app_0.1.7_darwin_arm64.zip'), zipFiles([
        { name: format === 'zip-parent' ? '../escaped' : 'link', content: '/tmp', mode: format === 'zip-link' ? 0o120777 : 0o100755 },
      ]))
    } else {
      const staging = join(release, 'unsafe')
      await mkdir(staging)
      await writeFile(join(staging, 'file'), 'unrelated')
      await symlink('/tmp', join(staging, 'link'))
      const args = format === 'tar-link' ? ['link'] : ['--transform=s,file,../escaped,', 'file']
      await new Promise<void>((resolve, reject) => {
        execFile('tar', ['-czf', join(release, 'zero-app_0.1.7_linux_amd64.tar.gz'), '-C', staging, ...args], (error) => error === null ? resolve() : reject(error))
      })
    }
    await writeChecksums(sandbox)
    const result = await run('install.sh', sandbox, darwin ? { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'arm64' } : {})
    assert.notEqual(result.code, 0, format)
    assert.match(result.stderr, /unsafe archive/, format)
    assert.equal(await exists(cliPath(sandbox)), false)
    assert.equal(await exists(recordPath(sandbox)), false)
    assert.equal(await exists(join(sandbox.home, '.local/share')), false)
  }
})

// --- zero-desktop to Zero (decision 0151) ---

// fingerprintOf runs the scripts' own shared:ownership fingerprint on path, so
// a hand-made record matches what an install before decision 0151 wrote.
async function fingerprintOf(sandbox: Sandbox, path: string): Promise<string> {
  const text = await readFile(join(scriptsDir, 'install.sh'), 'utf8')
  const block = /^# shared:ownership:begin\n([\s\S]*?)^# shared:ownership:end$/m.exec(text)?.[1] ?? ''
  const work = await mkdtemp(join(sandbox.root, 'fingerprint-'))
  const program = [
    'has() { command -v "$1" >/dev/null 2>&1; }',
    'fail() { exit 1; }',
    block,
    'TAB="$(printf \'\\t\')"',
    `TMP=${JSON.stringify(work)}`,
    'fingerprint "$1"',
  ].join('\n')
  return new Promise((resolve, reject) => {
    execFile('/bin/sh', ['-c', program, 'sh', path], { env: { PATH: SYSTEM_PATH } }, (error, stdout) => {
      if (error === null) resolve(stdout.trim())
      else reject(error)
    })
  })
}

interface LegacyInstall {
  app: string
  link: string
  entry: string
  icon: string
}

// createLegacyInstall lays out what install.sh wrote before decision 0151 on
// Linux: zero, the zero-desktop app, its PATH link, desktop entry, and icon,
// with the ownership record naming them.
async function createLegacyInstall(sandbox: Sandbox): Promise<LegacyInstall> {
  const data = join(sandbox.home, '.local/share')
  const app = join(data, 'zero-desktop/app')
  await writeExecutable(join(app, 'zero-desktop'), '#!/bin/sh\necho "zero-desktop 0.1.6 abc123"\n')
  await writeExecutable(join(app, 'bin/zero'), fakeZero('0.1.6 (abc123)'))
  await writeFile(join(app, 'zero-desktop.png'), 'old png')
  await writeExecutable(cliPath(sandbox), fakeZero('0.1.6 (abc123)'))
  const link = cliPath(sandbox, 'zero-desktop')
  await symlink(join(app, 'zero-desktop'), link)
  const entry = join(data, 'applications/zero-desktop.desktop')
  await mkdir(dirname(entry), { recursive: true })
  await writeFile(entry, '[Desktop Entry]\nName=Zero\n')
  const icon = join(data, 'icons/hicolor/512x512/apps/zero-desktop.png')
  await mkdir(dirname(icon), { recursive: true })
  await writeFile(icon, 'old png')
  const rows: string[] = []
  const owned: [string, string][] = [['cli', cliPath(sandbox)], ['app', app], ['link', link], ['entry', entry], ['icon', icon]]
  for (const [role, path] of owned) {
    rows.push(`${role}\t${path}\t${await fingerprintOf(sandbox, path)}\n`)
  }
  await mkdir(dirname(recordPath(sandbox)), { recursive: true })
  await writeFile(recordPath(sandbox), `zero-install-v1\nname\tzero\n${rows.join('')}`)
  return { app, link, entry, icon }
}

void test('install.sh: retires a zero-desktop install and moves its page state and window looks', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  const old = await createLegacyInstall(sandbox)
  const data = join(sandbox.home, '.local/share')
  await writeExecutable(join(data, 'zero-desktop/localstorage/page.localstorage'), 'tabs')
  await mkdir(join(data, 'zero-desktop/.cache'), { recursive: true })
  await mkdir(join(sandbox.home, '.config/zero-desktop'), { recursive: true })
  await writeFile(join(sandbox.home, '.config/zero-desktop/appearance.json'), '{"looks":1}')
  const before = await readFile(recordPath(sandbox))
  await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
  assertOk(await run('install-dev.sh', sandbox))
  assert.deepEqual(await readFile(recordPath(sandbox)), before)
  for (const path of [old.app, old.link, old.entry, old.icon]) assert.ok(await entryExists(path), path)
  assert.equal(await readFile(join(data, 'zero-desktop/localstorage/page.localstorage'), 'utf8'), 'tabs')
  assert.equal(await exists(join(data, 'zero-dev-app/localstorage')), false)
  assert.equal(await exists(join(sandbox.home, '.config/Zero Dev/appearance.json')), false)
  const result = await run('install.sh', sandbox)
  assertOk(result)
  for (const path of [old.app, old.link, old.entry, old.icon]) {
    assert.equal(await entryExists(path), false, path)
    assert.ok(result.stdout.includes(`retired ${path}`), result.stdout)
  }
  assert.ok(await isExecutable(join(data, 'zero-app/app/zero-app')))
  assert.ok(await exists(join(data, 'applications/zero-app.desktop')))
  assert.equal(await readFile(join(data, 'zero-app/localstorage/page.localstorage'), 'utf8'), 'tabs')
  assert.ok(await exists(join(data, 'zero-app/.cache')))
  assert.equal(await entryExists(join(data, 'zero-desktop')), false)
  assert.match(result.stdout, /moved page state/)
  assert.equal(await readFile(join(sandbox.home, '.config/Zero/appearance.json'), 'utf8'), '{"looks":1}')
  assert.equal(await entryExists(join(sandbox.home, '.config/zero-desktop')), false)
  assert.match(await readFile(cliPath(sandbox), 'utf8'), /0\.1\.7/)
  const record = await readFile(recordPath(sandbox), 'utf8')
  assert.doesNotMatch(record, /zero-desktop|\nlink\t/)
  for (const role of ['cli', 'app', 'entry', 'icon']) assert.ok(record.includes(`\n${role}\t`), role)
  // A second run has nothing left to move.
  const again = await run('install.sh', sandbox)
  assertOk(again)
  assert.doesNotMatch(again.stdout, /retired|moved/)
})

void test('install.sh: state under the new name wins; modified old paths are kept and reported', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  const old = await createLegacyInstall(sandbox)
  const data = join(sandbox.home, '.local/share')
  await writeExecutable(join(data, 'zero-desktop/localstorage/page.localstorage'), 'old tabs')
  await writeExecutable(join(data, 'zero-app/localstorage/page.localstorage'), 'new tabs')
  await mkdir(join(sandbox.home, '.config/zero-desktop'), { recursive: true })
  await writeFile(join(sandbox.home, '.config/zero-desktop/appearance.json'), 'old looks')
  await mkdir(join(sandbox.home, '.config/Zero'), { recursive: true })
  await writeFile(join(sandbox.home, '.config/Zero/appearance.json'), 'new looks')
  await writeFile(old.entry, '[Desktop Entry]\nName=Edited\n')
  const result = await run('install.sh', sandbox)
  assertOk(result)
  assert.ok(result.stdout.includes(`kept ${old.entry}: ownership changed`), result.stdout)
  assert.equal(await readFile(old.entry, 'utf8'), '[Desktop Entry]\nName=Edited\n')
  assert.equal(await entryExists(old.app), false)
  assert.match(result.stdout, /already has page state/)
  assert.equal(await readFile(join(data, 'zero-desktop/localstorage/page.localstorage'), 'utf8'), 'old tabs')
  assert.equal(await readFile(join(data, 'zero-app/localstorage/page.localstorage'), 'utf8'), 'new tabs')
  assert.equal(await readFile(join(sandbox.home, '.config/zero-desktop/appearance.json'), 'utf8'), 'old looks')
  assert.equal(await readFile(join(sandbox.home, '.config/Zero/appearance.json'), 'utf8'), 'new looks')
  assert.doesNotMatch(await readFile(recordPath(sandbox), 'utf8'), /zero-desktop/)
})

void test('install.sh: cli-only keeps a zero-desktop install and its record rows', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox)
  const old = await createLegacyInstall(sandbox)
  const before = (await readFile(recordPath(sandbox), 'utf8')).split('\n').filter((line) => !line.startsWith('cli\t'))
  assertOk(await run('install.sh', sandbox, {}, CLI_ONLY))
  for (const path of [old.app, old.link, old.entry, old.icon]) assert.ok(await entryExists(path), path)
  const after = (await readFile(recordPath(sandbox), 'utf8')).split('\n').filter((line) => !line.startsWith('cli\t'))
  assert.deepEqual(after, before)
})

void test('install.sh: a release without zero-app assets fails before changing a zero-desktop install', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox)
  await createDesktopRelease(sandbox, { legacy: true })
  const old = await createLegacyInstall(sandbox)
  const record = await readFile(recordPath(sandbox), 'utf8')
  const cli = await readFile(cliPath(sandbox), 'utf8')
  const result = await run('install.sh', sandbox)
  assert.notEqual(result.code, 0)
  assert.ok(result.stderr.includes('has no zero-app_0.1.7_linux_amd64.tar.gz'), result.stderr)
  assert.match(result.stderr, /nothing installed/)
  assert.equal(await readFile(recordPath(sandbox), 'utf8'), record)
  assert.equal(await readFile(cliPath(sandbox), 'utf8'), cli)
  for (const path of [old.app, old.link, old.entry, old.icon]) assert.ok(await entryExists(path), path)
  assert.equal(await exists(join(sandbox.home, '.local/share/zero-app')), false)
})

void test('macOS: retires zero-desktop.app and moves window looks; an unrelated Zero.app collides', async (t) => {
  const env = { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'arm64' }
  const sandbox = await createSandbox(t.after.bind(t))
  await createRelease(sandbox, { os: 'darwin', arch: 'arm64' })
  await createDesktopRelease(sandbox)
  const apps = join(sandbox.home, 'Applications')
  const support = join(sandbox.home, 'Library/Application Support')
  const oldApp = join(apps, 'zero-desktop.app')
  await writeExecutable(join(oldApp, 'Contents/MacOS/zero-desktop'), '#!/bin/sh\nexit 1\n')
  await writeExecutable(join(oldApp, 'Contents/Resources/bin/zero'), fakeZero('0.1.6'))
  await writeExecutable(join(sandbox.home, '.local/bin/zero'), fakeZero('0.1.6'))
  await mkdir(join(support, 'zero'), { recursive: true })
  const rows = [
    `cli\t${cliPath(sandbox)}\t${await fingerprintOf(sandbox, cliPath(sandbox))}\n`,
    `app\t${oldApp}\t${await fingerprintOf(sandbox, oldApp)}\n`,
  ]
  await writeFile(join(support, 'zero/install.tsv'), `zero-install-v1\nname\tzero\n${rows.join('')}`)
  await mkdir(join(support, 'zero-desktop'), { recursive: true })
  await writeFile(join(support, 'zero-desktop/appearance.json'), 'looks')
  const result = await run('install.sh', sandbox, env)
  assertOk(result)
  assert.equal(await entryExists(oldApp), false)
  assert.ok(await isExecutable(join(apps, 'Zero.app/Contents/MacOS/Zero')))
  assert.equal(await readFile(join(support, 'Zero/appearance.json'), 'utf8'), 'looks')
  assert.doesNotMatch(await readFile(join(support, 'zero/install.tsv'), 'utf8'), /zero-desktop/)

  const stranger = await createSandbox(t.after.bind(t))
  await createRelease(stranger, { os: 'darwin', arch: 'arm64' })
  await createDesktopRelease(stranger)
  const unrelated = join(stranger.home, 'Applications/Zero.app/Contents/MacOS/Zero')
  await writeExecutable(unrelated, 'stranger')
  const collision = await run('install.sh', stranger, env)
  assert.notEqual(collision.code, 0)
  assert.ok(collision.stderr.includes(`collision: ${join(stranger.home, 'Applications/Zero.app')}`), collision.stderr)
  assert.equal(await readFile(unrelated, 'utf8'), 'stranger')
  assert.equal(await exists(cliPath(stranger)), false)
})

// --- checksums.txt ---

const CHECKSUMS_CLI = 'zero_0.1.7_linux_amd64.tar.gz'
const CHECKSUMS_DESKTOP = 'zero-app_0.1.7_linux_amd64.tar.gz'

void test('install.sh: downloads checksums.txt once and accepts a binary-mode marker', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  const checksums = join(sandbox.env.STUB_RELEASE_DIR ?? '', 'checksums.txt')
  await writeFile(checksums, (await readFile(checksums, 'utf8')).replace(`  ${CHECKSUMS_DESKTOP}`, ` *${CHECKSUMS_DESKTOP}`))
  assertOk(await run('install.sh', sandbox))
  assert.ok(await isExecutable(cliPath(sandbox)))
  assert.ok(await isExecutable(join(sandbox.home, '.local/share/zero-app/app/zero-app')))
  const log = await readFile(sandbox.log, 'utf8')
  assert.equal(log.match(/releases\/download\/v0\.1\.7\/checksums\.txt/g)?.length, 1, log)
})

void test('install.sh: missing, mismatched, absent, duplicate, or malformed checksums install nothing', async (t) => {
  const cases = [
    { failure: 'no-file', asset: CHECKSUMS_CLI, args: [] },
    { failure: 'no-file', asset: CHECKSUMS_CLI, args: CLI_ONLY },
    ...['mismatch', 'no-line', 'duplicate', 'malformed'].flatMap((failure) => [
      { failure, asset: CHECKSUMS_CLI, args: [] },
      { failure, asset: CHECKSUMS_DESKTOP, args: [] },
      { failure, asset: CHECKSUMS_CLI, args: CLI_ONLY },
    ]),
  ]
  for (const { failure, asset, args } of cases) {
    const label = `${failure} ${asset} ${args.join(' ')}`
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox)
    assertOk(await run('install.sh', sandbox))
    const app = join(sandbox.home, '.local/share/zero-app/app/zero-app')
    const record = await readFile(recordPath(sandbox), 'utf8')
    const cli = await readFile(cliPath(sandbox), 'utf8')
    const desktop = await readFile(app, 'utf8')
    // A newer release, so an unchanged installation proves nothing installed.
    await createFullRelease(sandbox, { version: '0.1.8' })
    const release = sandbox.env.STUB_RELEASE_DIR ?? ''
    const checksums = join(release, 'checksums.txt')
    const target = asset.replace('0.1.7', '0.1.8')
    const lines = (await readFile(checksums, 'utf8')).split('\n').filter((line) => line !== '')
    const line = lines.find((entry) => entry.endsWith(`  ${target}`)) ?? ''
    const others = lines.filter((entry) => entry !== line)
    let message = ''
    if (failure === 'no-file') {
      await rm(checksums)
      message = 'could not download checksums.txt from zero v0.1.8'
    } else if (failure === 'mismatch') {
      // Corrupt bytes: the checksum, not the archive check, must reject them.
      await writeFile(join(release, target), 'bad')
      message = `${target} does not match its checksum in zero v0.1.8`
    } else if (failure === 'no-line') {
      await writeFile(checksums, `${others.join('\n')}\n`)
      message = `checksums.txt of zero v0.1.8 has no line for ${target}`
    } else if (failure === 'duplicate') {
      await writeFile(checksums, `${[...others, line, line].join('\n')}\n`)
      message = `checksums.txt of zero v0.1.8 has 2 lines for ${target}`
    } else {
      await writeFile(checksums, `${[...others, `${line.slice(0, 63).toUpperCase()}F  ${target}`].join('\n')}\n`)
      message = `checksums.txt of zero v0.1.8 has a malformed digest for ${target}`
    }
    const result = await run('install.sh', sandbox, { STUB_LATEST: 'https://github.com/flexdinesh/zero/releases/tag/v0.1.8' }, [...args, '--name', 'new-zero'])
    assert.notEqual(result.code, 0, label)
    assert.ok(result.stderr.includes(message), `${label}\n${result.stderr}`)
    assert.doesNotMatch(result.stderr, /invalid archive|unsafe archive/, label)
    assert.equal(await readFile(recordPath(sandbox), 'utf8'), record, label)
    assert.equal(await readFile(cliPath(sandbox), 'utf8'), cli, label)
    assert.equal(await readFile(app, 'utf8'), desktop, label)
    assert.equal(await exists(cliPath(sandbox, 'new-zero')), false, label)
  }
})

// --- install-dev.sh (decision 0134) ---

// pathWithout links every system executable except names into a directory, so
// a tool on the host's /usr/bin still counts as missing.
async function pathWithout(sandbox: Sandbox, names: string[]): Promise<string> {
  const bin = join(sandbox.root, 'system')
  await mkdir(bin, { recursive: true })
  for (const dir of SYSTEM_PATH.split(':')) {
    for (const name of await readdir(dir)) {
      if (names.includes(name) || await entryExists(join(bin, name))) continue
      await symlink(join(dir, name), join(bin, name))
    }
  }
  return `${sandbox.stubs}:${bin}`
}

void test('install-dev.sh: builds main by default with the ref\'s own dist task, trusting only the clone', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
  const result = await run('install-dev.sh', sandbox)
  assertOk(result)
  assert.match(await readFile(cliPath(sandbox, 'zero-dev'), 'utf8'), /0.0.0-dev.main/)
  const log = await readFile(sandbox.log, 'utf8')
  assert.match(log, /^git clone --quiet --filter=blob:none --no-checkout https:\/\/github\.com\/flexdinesh\/zero\.git /m)
  assert.ok(log.includes(`checkout --quiet --detach ${SHA}`), log)
  assert.match(log, /^mise install version=0\.0\.0-dev\.main trusted=\S+\/src pwd=\S+\/src$/m)
  assert.match(log, /^mise run dist version=0\.0\.0-dev\.main trusted=\S+\/src pwd=\S+\/src$/m)
  assert.doesNotMatch(log, /dist:image|releases\/download/)
  assert.match(result.stdout, /Docker is not running, so no zero-dev:0\.0\.0-dev\.main image/)
})

void test('install-dev.sh: branches become version slugs; commits on origin branches use g<sha12>', async (t) => {
  const cases = [
    { ref: 'feat/x-1', branch: true, version: '0.0.0-dev.feat-x-1' },
    { ref: 'Fix__Weird//name-', branch: true, version: '0.0.0-dev.Fix-Weird-name' },
    { ref: '0123', branch: true, version: '0.0.0-dev.b-0123' },
    { ref: SHA.slice(0, 7).toUpperCase(), branch: false, version: `0.0.0-dev.g${SHA.slice(0, 12)}` },
    { ref: SHA, branch: false, version: `0.0.0-dev.g${SHA.slice(0, 12)}` },
  ]
  for (const { ref, branch, version } of cases) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version })
    const result = await run('install-dev.sh', sandbox, { STUB_BRANCHES: branch ? `main ${ref}` : 'main' }, ['--ref', ref])
    assertOk(result)
    assert.match(await readFile(cliPath(sandbox, 'zero-dev'), 'utf8'), new RegExp(version.replaceAll('.', '\\.')), ref)
  }
})

void test('install-dev.sh: fork commits, tags, and unknown refs stop before building or installing', async (t) => {
  for (const ref of [FORK_SHA, FORK_SHA.slice(0, 9), 'v0.2.0', 'deadbee', 'abc12']) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
    const result = await run('install-dev.sh', sandbox, {}, ['--ref', ref])
    assert.notEqual(result.code, 0, ref)
    if (ref.startsWith(FORK_SHA.slice(0, 9))) assert.match(result.stderr, /on no origin branch; forks are not supported/)
    assert.ok(result.stderr.includes(ref), result.stderr)
    assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /mise/)
    assert.equal(await exists(cliPath(sandbox, 'zero-dev')), false)
    assert.equal(await exists(join(sandbox.home, '.local/share')), false)
  }
})

void test('install-dev.sh: refs without a dist task and failed builds change nothing', async (t) => {
  const failures: Record<string, string>[] = [{ STUB_NO_DIST: '1' }, { STUB_DIST_FAIL: '1' }]
  for (const env of failures) {
    const sandbox = await createSandbox(t.after.bind(t))
    await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
    const result = await run('install-dev.sh', sandbox, env)
    assert.notEqual(result.code, 0)
    assert.match(result.stderr, 'STUB_NO_DIST' in env ? /predates install-dev/ : /build of main failed; nothing was installed/)
    assert.equal(await exists(cliPath(sandbox, 'zero-dev')), false)
    assert.equal(await exists(recordPath(sandbox, 'zero-dev')), false)
  }
})

void test('install-dev.sh: builds the zero-dev image when Docker runs; a failed image still installs', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox, { version: '0.0.0-dev.main' })
  const result = await run('install-dev.sh', sandbox, { STUB_DOCKER: '0' })
  assertOk(result)
  assert.match(await readFile(sandbox.log, 'utf8'), /^mise run dist:image version=0\.0\.0-dev\.main trusted=\S+\/src pwd=\S+\/src$/m)
  assert.match(result.stdout, /built zero-dev:0\.0\.0-dev\.main for zero-dev attach/)
  const uninstall = await run('uninstall.sh', sandbox, { STUB_DOCKER_IMAGES: 'zero-dev:0.0.0-dev.main\nzero-dev:0.0.0-dev.old\n' }, ['--dev'])
  assertOk(uninstall)
  assert.match(uninstall.stdout, /docker image rm zero-dev:0\.0\.0-dev\.main zero-dev:0\.0\.0-dev\.old/)
})

void test('install-dev.sh: missing git, mise, or jq stops with a hint before changing anything', async (t) => {
  for (const tool of ['git', 'mise', 'jq']) {
    const sandbox = await createSandbox(t.after.bind(t), { without: [tool] })
    const result = await run('install-dev.sh', sandbox, { PATH: await pathWithout(sandbox, [tool]) })
    assert.notEqual(result.code, 0, tool)
    assert.match(result.stderr, new RegExp(`${tool} is required`))
    assert.deepEqual(await readdir(sandbox.home), [])
  }
})

void test('install-dev.sh: a running app or macOS Intel stops before cloning', async (t) => {
  const stops: Record<string, string>[] = [{ STUB_PGREP: '0' }, { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'x86_64' }]
  for (const env of stops) {
    const sandbox = await createSandbox(t.after.bind(t))
    const result = await run('install-dev.sh', sandbox, env)
    assert.notEqual(result.code, 0)
    assert.match(result.stderr, 'STUB_PGREP' in env ? /Zero Dev app is running/ : /macOS Intel/)
    assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /git clone/)
  }
})

void test('stable and dev register, update and uninstall independently', async (t) => {
  for (const first of ['zero', 'zero-dev']) {
    const sandbox = await createSandbox(t.after.bind(t))
    const data = join(sandbox.home, '.local/share')
    const other = first === 'zero' ? 'zero-dev' : 'zero'
    for (const { script, version, profile } of CHANNELS) {
      await createFullRelease(sandbox, { version })
      // The other app may be open during installation or updates.
      const running = profile === 'zero' ? 'zero-dev-app' : 'zero-app'
      assertOk(await run(script, sandbox, { STUB_RUNNING_APP: running }))
      await writeFile(join(dirname(recordPath(sandbox, profile)), 'roots.json'), profile)
      const registration = `xdg-mime default ${profile}-app.desktop x-scheme-handler/${profile}`
      assert.ok((await readFile(sandbox.log, 'utf8')).includes(registration))
    }
    const components = (profile: string) => [
      cliPath(sandbox, profile),
      recordPath(sandbox, profile),
      join(data, `${profile}-app/app/${profile}-app`),
      join(data, `${profile}-app/app/bin/zero`),
      join(data, `applications/${profile}-app.desktop`),
      join(data, `icons/hicolor/512x512/apps/${profile}-app.png`),
    ]
    const surviving = components(other)
    const before = await Promise.all(surviving.map((path) => readFile(path)))
    const env = { STUB_RUNNING_APP: `${other}-app` }
    if (first === 'zero') {
      await createFullRelease(sandbox, { version: '0.1.8' })
      assertOk(await run('install.sh', sandbox, { ...env, STUB_LATEST: 'https://github.com/flexdinesh/zero/releases/tag/v0.1.8' }))
      assert.match(await readFile(cliPath(sandbox, first), 'utf8'), /0\.1\.8/)
    } else {
      await createFullRelease(sandbox, { version: '0.0.0-dev.feature' })
      assertOk(await run('install-dev.sh', sandbox, { ...env, STUB_BRANCHES: 'main feature' }, ['--ref', 'feature']))
      assert.match(await readFile(cliPath(sandbox, first), 'utf8'), /0\.0\.0-dev\.feature/)
    }
    assertOk(await run('uninstall.sh', sandbox, env, first === 'zero-dev' ? ['--dev'] : []))
    for (const path of components(first)) assert.equal(await entryExists(path), false, path)
    assert.deepEqual(await Promise.all(surviving.map((path) => readFile(path))), before)
    for (const profile of [first, other]) {
      assert.equal(await readFile(join(dirname(recordPath(sandbox, profile)), 'roots.json'), 'utf8'), profile)
    }
  }
})

void test('install-dev.sh refuses a ref producing only the former stable-named archives', async (t) => {
  const sandbox = await createSandbox(t.after.bind(t))
  await createFullRelease(sandbox)
  assertOk(await run('install.sh', sandbox))
  const stable = await readFile(recordPath(sandbox))
  const release = sandbox.env.STUB_RELEASE_DIR ?? ''
  for (const prefix of ['zero', 'zero-app']) {
    await writeFile(join(release, `${prefix}_0.0.0-dev.main_linux_amd64.tar.gz`),
      await readFile(join(release, `${prefix}_0.1.7_linux_amd64.tar.gz`)))
  }
  const result = await run('install-dev.sh', sandbox, { STUB_DOCKER: '0' })
  assert.notEqual(result.code, 0)
  assert.match(result.stderr, /separate Zero Dev install; pick a newer ref/)
  assert.deepEqual(await readFile(recordPath(sandbox)), stable)
  assert.equal(await exists(recordPath(sandbox, 'zero-dev')), false)
  assert.equal(await exists(cliPath(sandbox, 'zero-dev')), false)
  assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /mise run dist:image/)
})

for (const { script, profile, version, appName } of CHANNELS) {
  void test(`${script}: signs staged macOS bundle and preserves signed updates and existing files on failure`, async (t) => {
    const sandbox = await createSandbox(t.after.bind(t))
    const env = { STUB_UNAME_S: 'Darwin', STUB_UNAME_M: 'arm64' }
    await createRelease(sandbox, { os: 'darwin', arch: 'arm64', version })
    await createDesktopRelease(sandbox, { version })
    const app = join(sandbox.home, 'Applications', `${appName}.app`)
    const record = join(sandbox.home, 'Library/Application Support', profile, 'install.tsv')
    for (const signature of ['unsigned', 'adhoc', 'developer']) {
      await writeFile(sandbox.log, '')
      assertOk(await run(script, sandbox, { ...env, STUB_SIGNATURE: signature }))
      const calls = (await readFile(sandbox.log, 'utf8')).split('\n').filter((line) => line.startsWith('codesign '))
      const stage = calls[0]?.slice('codesign --display --verbose=4 '.length) ?? ''
      assert.ok(stage.endsWith(`/desktop/${appName}.app`), stage)
      assert.notEqual(stage, app)
      const expected = [`codesign --display --verbose=4 ${stage}`]
      if (signature !== 'developer') expected.push(`codesign --force --sign - ${stage}`)
      expected.push(`codesign --verify --strict ${stage}`)
      assert.deepEqual(calls, expected)
      assert.equal(await exists(join(app, 'Contents/_CodeSignature/CodeResources')), signature !== 'developer')
      assert.equal(await readFile(join(app, 'Contents/Resources/bin/zero'), 'utf8'), fakeZero(version))
    }
    const paths = [cliPath(sandbox, profile), record, app]
    const before = await Promise.all(paths.map((path) => fingerprintOf(sandbox, path)))
    const failures: Record<string, string>[] = [
      { STUB_SIGNATURE: 'unreadable' },
      { STUB_SIGNATURE: 'adhoc', STUB_SIGN_FAIL: '1' },
      { STUB_SIGNATURE: 'adhoc', STUB_VERIFY_FAIL: '1' },
      { STUB_SIGNATURE: 'developer', STUB_VERIFY_FAIL: '1' },
    ]
    for (const failure of failures) {
      await writeFile(sandbox.log, '')
      const result = await run(script, sandbox, { ...env, ...failure }, ['--name', 'new-name'])
      assert.notEqual(result.code, 0)
      assert.match(result.stderr, /nothing installed/)
      assert.deepEqual(await Promise.all(paths.map((path) => fingerprintOf(sandbox, path))), before)
      assert.equal(await exists(cliPath(sandbox, 'new-name')), false)
      if (failure.STUB_SIGNATURE === 'developer') {
        assert.doesNotMatch(await readFile(sandbox.log, 'utf8'), /codesign --force/)
      }
    }
    await rm(sandbox.env.STUB_CODESIGN ?? '')
    const missing = await run(script, sandbox, env)
    assert.notEqual(missing.code, 0)
    assert.match(missing.stderr, /missing .*codesign; nothing installed/)
    assert.deepEqual(await Promise.all(paths.map((path) => fingerprintOf(sandbox, path))), before)
    if (profile === 'zero') assertOk(await run(script, sandbox, env, CLI_ONLY))
    assertOk(await run('uninstall.sh', sandbox, env, profile === 'zero-dev' ? ['--dev'] : []))
    for (const path of paths) assert.equal(await entryExists(path), false, path)
  })
}
