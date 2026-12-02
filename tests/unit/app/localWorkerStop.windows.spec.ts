// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Real child process, real `stopOwnedLocalWorker`. The Windows job selects this file by its name;
// it carries no platform gate, so Ubuntu runs it too, with the assertions of its own platform:
//   win32:  the shutdown request is sent over IPC, the child drains and exits 0 by itself, and
//           `kill` is never called (a TerminateProcess would leave no marker and no exit code 0);
//   POSIX:  SIGTERM through `kill('SIGTERM')`, which the child handles and exits 0.
const mocks = vi.hoisted(() => ({
  directory: '',
  kills: [] as Array<string | number | undefined>,
  exits: [] as Array<{ code: number | null; signal: NodeJS.Signals | null }>,
}))
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const spawnObserved = ((...args: Parameters<typeof actual.spawn>) => {
    const child = actual.spawn(...args)
    const kill = child.kill.bind(child)
    child.kill = ((signal?: NodeJS.Signals | number) => {
      mocks.kills.push(signal)
      return kill(signal)
    }) as typeof child.kill
    child.once('exit', (code, signal) => mocks.exits.push({ code, signal }))
    return child
  }) as typeof actual.spawn
  return { ...actual, spawn: spawnObserved, default: { ...actual, spawn: spawnObserved } }
})
vi.mock('electron', () => ({
  app: { getPath: () => mocks.directory, getAppPath: () => mocks.directory, isPackaged: false },
}))
vi.mock('../../../src/app/main/worker/localWorkerCompatibility', () => ({
  isReusableLocalWorkerConnection: async () => true,
  resolveLocalWorkerReusePolicy: () => ({ canReuse: true }),
}))
vi.mock('../../../src/app/main/controlSurface/runtimeAppVersion', () => ({
  readRuntimeAppVersion: () => 'test-version',
}))
vi.mock('../../../src/platform/process/workerOwnerLock', () => ({
  acquireWorkerOwnerLock: () => ({ status: 'acquired', release: () => {} }),
}))
vi.mock('../../../src/app/main/controlSurface/remote/resolveControlSurfaceConnectionInfo', () => ({
  resolveControlSurfaceConnectionInfoFromUserData: async () => null,
}))

// The Worker side of the contract, reduced to what the Desktop's stop can observe: it reports how
// it was asked to stop, takes a moment to "drain", and exits 0.
const workerFixture = `
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const userData = process.argv[process.argv.indexOf('--user-data') + 1]
const stop = how => {
  writeFileSync(join(userData, 'stopped-by'), how)
  setTimeout(() => process.exit(0), 100)
}
process.on('message', message => {
  if (message && message.type === 'opencove.worker.shutdown') stop('ipc')
})
process.on('SIGTERM', () => stop('signal'))
process.stdout.write(JSON.stringify({
  version: 1, pid: process.pid, hostname: '127.0.0.1', port: 4321, token: 'fixture-token',
  createdAt: new Date().toISOString(), appVersion: 'test-version', startedBy: 'desktop',
}) + '\\n')
setInterval(() => {}, 1000)
`

beforeEach(async () => {
  mocks.kills.length = 0
  mocks.exits.length = 0
  mocks.directory = await mkdtemp(join(tmpdir(), 'opencove-real-stop-'))
  await mkdir(join(mocks.directory, 'out', 'main'), { recursive: true })
  await writeFile(join(mocks.directory, 'out', 'main', 'worker.js'), workerFixture)
})

afterEach(async () => {
  await rm(mocks.directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
})

it('stops the Worker it started by the cooperative request on win32 and by SIGTERM elsewhere', async () => {
  const manager = await import('../../../src/app/main/worker/localWorkerManager')
  await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })
  expect(manager.hasOwnedLocalWorkerProcess()).toBe(true)

  await expect(manager.stopOwnedLocalWorker()).resolves.toBe(true)

  expect(manager.hasOwnedLocalWorkerProcess()).toBe(false)
  const windows = process.platform === 'win32'
  await expect(readFile(join(mocks.directory, 'stopped-by'), 'utf8')).resolves.toBe(
    windows ? 'ipc' : 'signal',
  )
  // The Worker drained and ended itself on both paths.
  expect(mocks.exits).toEqual([{ code: 0, signal: null }])
  expect(mocks.kills).toEqual(windows ? [] : ['SIGTERM'])
}, 30_000)
