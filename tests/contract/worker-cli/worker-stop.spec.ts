import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { stopWorkerLifecycle } from '../../../src/app/cli/workerLifecycle.mjs'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import {
  startRemoteWorker,
  stopRemoteWorker,
} from '../../e2e/m6.endpoints-mounts.integration.helpers'
import { expectDisposed, startStopFixture } from './workerStop.helpers'

const run = promisify(execFile)

test('opencove worker stop leaves the state of a Worker that disposed itself', async () => {
  const fixture = await startStopFixture()
  try {
    const stopped = await run(
      process.execPath,
      [path.resolve('out/cli/opencove.mjs'), 'worker', 'stop', '--user-data', fixture.profile],
      { env: { ...process.env, OPENCOVE_USER_DATA_DIR: '' }, windowsHide: true },
    )
    expect(stopped.stdout).toContain('stopped')
    await expectDisposed(fixture, await fixture.exited)
  } finally {
    await fixture.cleanup()
  }
})

test('a stop whose signal path hard-kills the Worker still leaves a disposed state', async () => {
  // Windows turns SIGTERM into TerminateProcess; a SIGKILL here is that, on every platform. The
  // stop request must have made the Worker dispose and exit before any signal is needed.
  const fixture = await startStopFixture()
  const signals: string[] = []
  try {
    const result = await stopWorkerLifecycle({
      userData: fixture.profile,
      userDataCandidates: [fixture.profile],
      stopTimeoutMs: 20_000,
      sendSignal: (pid: number, signal: NodeJS.Signals) => {
        signals.push(signal)
        process.kill(pid, 'SIGKILL')
      },
    })
    expect(result).toMatchObject({ status: 'stopped', stopped: true, startedBy: 'cli' })
    await expectDisposed(fixture, await fixture.exited)
    expect(signals).toEqual([])
  } finally {
    await fixture.cleanup()
  }
})

test('a managed runtime does not run worker.shutdown for the owner bearer and keeps its terminal', async () => {
  // A managed runtime stops only through its lease-gated worker.maintenance.stop.
  const root = await mkdtemp(path.join(tmpdir(), 'opencove-worker-managed-stop-'))
  const token = randomUUID()
  const worker = await startRemoteWorker({
    deploymentId: 'deployment-1',
    hostname: '127.0.0.1',
    port: 0,
    token,
    userDataDir: path.join(root, 'profile'),
    homeDir: path.join(root, 'home'),
    approveRoot: root,
  })
  try {
    const call = async (kind: string, id: string, payload: unknown = null) =>
      (await (
        await fetch(`http://127.0.0.1:${worker.port}/invoke`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ kind, id, payload }),
        })
      ).json()) as { ok: boolean; value?: unknown }
    const spawned = await call('command', 'pty.spawn', {
      cwd: root,
      command: '/bin/sh',
      args: ['-c', 'sleep 120'],
    })
    expect(spawned.ok, worker.logs()).toBe(true)
    expect((await call('command', 'worker.shutdown')).ok).toBe(false)
    const listed = (await call('query', 'system.operations', {})) as {
      value: { operations: { id: string }[] }
    }
    expect(listed.value.operations.map(op => op.id)).not.toContain('worker.shutdown')
    await new Promise(done => setTimeout(done, 1_500))
    expect(worker.child.exitCode).toBeNull()
    expect((await call('query', 'system.ping')).ok).toBe(true)
  } finally {
    await stopRemoteWorker(worker.child)
    await rm(root, { recursive: true, force: true })
  }
})
