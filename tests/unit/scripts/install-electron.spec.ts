// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { installElectron, MAX_TRIES } from '../../../scripts/lib/install-electron.mjs'

// `pnpm install` downloads Electron through a proxy in a cloud container, where about a third of
// the downloads died on an assertion inside undici. It is thrown from a socket event, so only a
// child process can fail on it and be started again.
describe('installElectron', () => {
  let directory = ''
  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'install-electron-'))
  })
  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  // A stand-in for electron/install.js: it counts its runs and fails the first `failures` of them
  // the way the real one does, with an error no promise in the process can catch.
  function fakeInstaller(failures: number) {
    const runs = join(directory, 'runs')
    const script = join(directory, 'install.cjs')
    writeFileSync(runs, '')
    writeFileSync(
      script,
      `const fs = require('node:fs')
fs.appendFileSync(${JSON.stringify(runs)}, 'x')
if (fs.readFileSync(${JSON.stringify(runs)}, 'utf8').length <= ${failures}) {
  setImmediate(() => { throw new Error('assert(!this.paused)') })
}
`,
    )
    return { script, runCount: () => readFileSync(runs, 'utf8').length }
  }

  async function install(script: string) {
    const logs: string[] = []
    const pauses: number[] = []
    const status = await installElectron({
      script,
      stdio: 'ignore',
      log: (line: string) => logs.push(line),
      sleep: async (ms: number) => {
        pauses.push(ms)
      },
    })
    return { status, logs, pauses }
  }

  it('starts the installer once, and says nothing, when it succeeds', async () => {
    const { script, runCount } = fakeInstaller(0)
    expect(await install(script)).toEqual({ status: 0, logs: [], pauses: [] })
    expect(runCount()).toBe(1)
  })

  it('starts it again in a new process after an uncaught error, and pauses in between', async () => {
    const { script, runCount } = fakeInstaller(MAX_TRIES - 1)
    const { status, logs, pauses } = await install(script)
    expect(status).toBe(0)
    expect(runCount()).toBe(MAX_TRIES)
    expect(pauses).toHaveLength(MAX_TRIES - 1)
    expect(pauses.every(ms => ms > 0 && ms <= 5_000)).toBe(true)
    expect(logs[0]).toContain(`try 1 of ${MAX_TRIES}`)
  })

  it('fails with the exit code of the installer after the last try', async () => {
    const { script, runCount } = fakeInstaller(MAX_TRIES)
    const { status, logs, pauses } = await install(script)
    expect(MAX_TRIES).toBe(4)
    expect(status).toBe(1)
    expect(runCount()).toBe(MAX_TRIES)
    expect(pauses).toHaveLength(MAX_TRIES - 1)
    expect(logs.at(-1)).toContain(`try ${MAX_TRIES} of ${MAX_TRIES}`)
  })

  it('fails when the installer cannot be started at all', async () => {
    const { status } = await install(join(directory, 'missing.cjs'))
    expect(status).not.toBe(0)
  })
})

describe('the postinstall script', () => {
  const read = (file: string) =>
    readFileSync(resolve(import.meta.dirname, '../../..', file), 'utf8')

  it('installs Electron through the retrying script', () => {
    expect(JSON.parse(read('package.json')).scripts.postinstall).toBe(
      'electron-builder install-app-deps && node scripts/install-electron.mjs',
    )
  })

  // Without it `pnpm install` would end green and leave no Electron. Running the script to its last
  // failure takes four seconds of real pauses, so this reads it instead.
  it('ends with the exit code of the installer', () => {
    expect(read('scripts/install-electron.mjs')).toMatch(
      /^process\.exitCode = await installElectron\(\{ script \}\)$/m,
    )
  })
})
