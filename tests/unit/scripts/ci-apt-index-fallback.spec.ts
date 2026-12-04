import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const script = resolve(
  import.meta.dirname,
  '../../../.github/actions/install-playwright-browsers/update-package-index.sh',
)
const deb822 = [
  'Types: deb',
  'URIs: http://azure.archive.ubuntu.com/ubuntu/',
  'Suites: noble',
  '',
].join('\n')
// Current runner images: the sources read this list through `mirror+file:`, regional host first.
const mirrors = [
  'http://us-east-1.ec2.archive.ubuntu.com/ubuntu/\tpriority:1',
  'https://archive.ubuntu.com/ubuntu/\tpriority:2',
  'https://security.ubuntu.com/ubuntu/\tpriority:3',
  '',
].join('\n')
const legacy = [
  'deb https://azure.archive.ubuntu.com/ubuntu noble main',
  'deb https://packages.microsoft.com/repos/edge stable main',
  '',
].join('\n')

const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

async function stub(dir: string, name: string, body: string): Promise<void> {
  const file = join(dir, name)
  await writeFile(file, `#!/usr/bin/env bash\n${body}\n`)
  await chmod(file, 0o755)
}

/** Runs the real script; `failing` lists the apt-get calls (1-based) that exit 1. */
async function run(failing: number[], env: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'apt-index-'))
  dirs.push(dir)
  const bin = join(dir, 'bin')
  const etc = join(dir, 'etc')
  await mkdir(bin)
  await mkdir(join(etc, 'sources.list.d'), { recursive: true })
  await writeFile(join(etc, 'sources.list.d', 'ubuntu.sources'), deb822)
  await writeFile(join(etc, 'sources.list'), legacy)
  await writeFile(join(etc, 'apt-mirrors.txt'), mirrors)
  const log = join(dir, 'calls.log')
  await stub(bin, 'sudo', 'exec "$@"')
  await stub(bin, 'timeout', `echo "timeout $1" >> "${log}"\nshift\nexec "$@"`)
  await stub(
    bin,
    'apt-get',
    `echo "apt-get $*" >> "${log}"\nn=$(grep -c '^apt-get' "${log}")\n[ "\${FAIL_FETCH:-}" = 1 ] && case " $* " in *" --error-on=any "*) exit 100;; esac\ncase " ${failing.join(' ')} " in *" $n "*) exit 1;; esac`,
  )
  const result = spawnSync('bash', [script], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, APT_ETC: etc, ...env },
    encoding: 'utf8',
  })
  const lines = (await readFile(log, 'utf8')).trim().split('\n')
  return {
    status: result.status,
    stdout: result.stdout,
    timeouts: lines.filter(l => l.startsWith('timeout ')).map(l => l.slice(8)),
    calls: lines.filter(l => l.startsWith('apt-get ')),
    deb822: await readFile(join(etc, 'sources.list.d', 'ubuntu.sources'), 'utf8'),
    legacy: await readFile(join(etc, 'sources.list'), 'utf8'),
    mirrors: await readFile(join(etc, 'apt-mirrors.txt'), 'utf8'),
  }
}

describe('CI apt package index refresh', () => {
  it('makes one attempt and leaves the sources alone when it succeeds', async () => {
    const r = await run([])
    expect(r.status).toBe(0)
    expect(r.calls).toEqual(['apt-get update -q --error-on=any'])
    expect(r.deb822).toBe(deb822)
    expect(r.legacy).toBe(legacy)
    expect(r.mirrors).toBe(mirrors)
  })

  it('switches to archive.ubuntu.com and tries exactly once more after a failure', async () => {
    const r = await run([1])
    expect(r.status).toBe(0)
    expect(r.calls).toHaveLength(2)
    expect(r.stdout).toContain('::warning::')
    expect(r.deb822).toBe(deb822.replace('azure.archive.ubuntu.com', 'archive.ubuntu.com'))
    expect(r.legacy).toContain('deb https://archive.ubuntu.com/ubuntu noble main')
    expect(r.mirrors).toBe(
      mirrors.replace('us-east-1.ec2.archive.ubuntu.com', 'archive.ubuntu.com'),
    )
  })

  it('switches any regional archive host in the mirror list and keeps the other entries', async () => {
    const r = await run([1])
    expect(r.mirrors).toBe(
      [
        'http://archive.ubuntu.com/ubuntu/\tpriority:1',
        'https://archive.ubuntu.com/ubuntu/\tpriority:2',
        'https://security.ubuntu.com/ubuntu/\tpriority:3',
        '',
      ].join('\n'),
    )
  })

  it('fails after exactly two attempts when both fail', async () => {
    const r = await run([1, 2, 3])
    expect(r.status).not.toBe(0)
    expect(r.calls).toHaveLength(2)
  })

  it('bounds the first attempt by the first timeout and the second by the second', async () => {
    const r = await run([1], {
      APT_INDEX_FIRST_TIMEOUT_S: '11',
      APT_INDEX_SECOND_TIMEOUT_S: '22',
    })
    expect(r.timeouts).toEqual(['11', '22'])
    const defaults = await run([1])
    expect(defaults.timeouts).toEqual(['240', '300'])
  })

  it('rewrites only Ubuntu archive URIs, not third-party sources', async () => {
    const r = await run([1])
    expect(r.legacy).toBe(
      [
        'deb https://archive.ubuntu.com/ubuntu noble main',
        'deb https://packages.microsoft.com/repos/edge stable main',
        '',
      ].join('\n'),
    )
    expect(r.deb822).toContain('Types: deb\n')
    expect(r.deb822).toContain('Suites: noble\n')
  })

  it('errors on any failed fetch in the first attempt only, so a fetch failure switches the mirror', async () => {
    const r = await run([], { FAIL_FETCH: '1' })
    expect(r.status).toBe(0)
    expect(r.calls).toEqual(['apt-get update -q --error-on=any', 'apt-get update -q'])
    expect(r.deb822).toContain('URIs: http://archive.ubuntu.com/ubuntu/')
  })
})
