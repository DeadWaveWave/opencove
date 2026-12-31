import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { expect, test } from '@playwright/test'
import { expectDisposed, startStopFixture, type StopFixture } from './workerStop.helpers'

async function invoke(
  fixture: StopFixture,
  kind: 'query' | 'command',
  id: string,
  payload: unknown = null,
) {
  const response = await fetch(`http://127.0.0.1:${fixture.worker.port}/invoke`, {
    method: 'POST',
    headers: { authorization: `Bearer ${fixture.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind, id, payload }),
  })
  return (await response.json()) as { ok: boolean; value?: { pid?: number }; error?: object }
}

test('a Worker whose output nobody reads any more keeps running and disposes itself with its parent', async () => {
  // A Desktop that crashes takes both away: the reader of the Worker's output, then the parent.
  const parent = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  await once(parent, 'spawn')
  const fixture = await startStopFixture({ parentPid: parent.pid! })
  try {
    const { child } = fixture.worker
    child.stdout.destroy()
    child.stderr.destroy()

    // The Worker writes a line when the process that hosts its terminals crashes.
    const terminal = { cwd: fixture.root, cols: 80, rows: 24 }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await invoke(fixture, 'command', 'pty.spawn', terminal)).toMatchObject({ ok: true })
      expect(await invoke(fixture, 'command', 'pty.debugCrashHost')).toMatchObject({ ok: true })
      expect(await invoke(fixture, 'query', 'system.ping')).toMatchObject({
        ok: true,
        value: { pid: child.pid },
      })
    }

    // The line about the ended parent has no reader either, and the disposal comes after it.
    parent.kill('SIGKILL')
    await expectDisposed(fixture, await fixture.exited)
  } finally {
    parent.kill('SIGKILL')
    await fixture.cleanup()
  }
})
