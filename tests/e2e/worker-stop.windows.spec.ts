import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { expectDisposed, startStopFixture } from '../contract/worker-cli/workerStop.helpers'

test.skip(process.platform !== 'win32', 'Windows only: a stop request versus TerminateProcess')

const run = promisify(execFile)

// On Windows SIGTERM is TerminateProcess, so only a stop request can make the Worker run its own
// disposal. This runs the CLI unmodified: no signal seam, the real `worker stop`.
test('opencove worker stop disposes a Worker on Windows instead of terminating it', async () => {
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
