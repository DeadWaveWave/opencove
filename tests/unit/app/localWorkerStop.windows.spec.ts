// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

// Real child process, real `stopOwnedLocalWorker`. The Windows job selects this file by its name;
// it carries no platform gate, so Ubuntu runs it too and pins that macOS and Linux still stop the
// Worker with SIGTERM while Windows sends the cooperative request (a TerminateProcess would leave
// no marker at all, because the child never runs again).
const mocks = vi.hoisted(() => ({ directory: '' }))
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
  mocks.directory = await mkdtemp(join(tmpdir(), 'opencove-real-stop-'))
  await mkdir(join(mocks.directory, 'out', 'main'), { recursive: true })
  await writeFile(join(mocks.directory, 'out', 'main', 'worker.js'), workerFixture)
})

afterEach(async () => {
  await rm(mocks.directory, { recursive: true, force: true })
})

it('stops the Worker it started by the cooperative request on win32 and by SIGTERM elsewhere', async () => {
  const manager = await import('../../../src/app/main/worker/localWorkerManager')
  await expect(manager.startLocalWorker()).resolves.toMatchObject({ status: 'running' })
  expect(manager.hasOwnedLocalWorkerProcess()).toBe(true)

  await expect(manager.stopOwnedLocalWorker()).resolves.toBe(true)

  expect(manager.hasOwnedLocalWorkerProcess()).toBe(false)
  await expect(readFile(join(mocks.directory, 'stopped-by'), 'utf8')).resolves.toBe(
    process.platform === 'win32' ? 'ipc' : 'signal',
  )
}, 30_000)
