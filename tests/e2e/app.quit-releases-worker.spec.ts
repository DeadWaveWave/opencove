import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { isZombieProcess } from '../support/processLiveness'
import { createTestUserDataDir, launchApp, removePathWithRetry } from './workspace-canvas.helpers'

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
  return !isZombieProcess(pid)
}

async function exists(path: string): Promise<boolean> {
  return await access(path).then(
    () => true,
    () => false,
  )
}

// Quitting Desktop must let the Worker it started drain and release its files on every platform.
// On Windows the Worker used to be ended with TerminateProcess, which left both files behind.
test('quitting the app drains its Worker: the process is gone and its lock and connection files are released', async () => {
  test.setTimeout(120_000)
  const userDataDir = await createTestUserDataDir()
  const connectionFile = join(userDataDir, 'worker-control-surface.json')
  const lockFile = join(userDataDir, 'opencove-worker.lock')

  try {
    const { electronApp } = await launchApp({
      windowMode: 'offscreen',
      userDataDir,
      cleanupUserDataDir: false,
      env: { OPENCOVE_WORKER_CLIENT: '1' },
    })

    let workerPid = 0
    try {
      await expect
        .poll(
          async () => {
            const text = await readFile(connectionFile, 'utf8').catch(() => '')
            workerPid = text ? (JSON.parse(text) as { pid: number }).pid : 0
            return workerPid
          },
          { timeout: 60_000 },
        )
        .toBeGreaterThan(0)
      expect(await exists(lockFile)).toBe(true)
    } finally {
      await electronApp.close()
    }

    expect(workerPid).toBeGreaterThan(0)
    await expect.poll(() => processIsAlive(workerPid), { timeout: 45_000 }).toBe(false)
    expect(await exists(lockFile)).toBe(false)
    expect(await exists(connectionFile)).toBe(false)
  } finally {
    await removePathWithRetry(userDataDir)
  }
})
