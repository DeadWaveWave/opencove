import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { stopWorkerLifecycle } from '../../../src/app/cli/workerLifecycle.mjs'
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
