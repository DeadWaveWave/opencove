import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { expectDisposed, startStopFixture, type StopFixture } from './workerStop.helpers'

async function invoke(fixture: StopFixture, id: string, payload: unknown = null) {
  const response = await fetch(`http://127.0.0.1:${fixture.worker.port}/invoke`, {
    method: 'POST',
    headers: { authorization: `Bearer ${fixture.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'query', id, payload }),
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

    // A folder that is gone is an unexpected system error: the Worker writes a line about it.
    const folder = path.join(fixture.root, 'gone')
    await mkdir(folder)
    await rm(folder, { recursive: true })
    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await invoke(fixture, 'filesystem.canonicalPath', { path: folder })).toMatchObject({
        ok: false,
        error: { code: 'common.unexpected' },
      })
      expect(await invoke(fixture, 'system.ping')).toMatchObject({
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
