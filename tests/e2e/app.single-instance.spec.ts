import { spawn } from 'node:child_process'
import { mkdir, readFile, rmdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { createTestUserDataDir, launchApp, removePathWithRetry } from './workspace-canvas.helpers'
import { resolveAppLaunchArguments, resolveAppLaunchEnvironment } from './workspace-canvas.app'

async function resolveElectronBinaryPath(): Promise<string> {
  const electronImport = await import('electron')
  const candidate =
    (electronImport as unknown as { default?: unknown }).default ??
    (electronImport as unknown as { 'module.exports'?: unknown })['module.exports']
  if (typeof candidate !== 'string' || candidate.trim().length === 0) {
    throw new Error('[e2e] Unable to resolve the Electron binary path.')
  }
  return candidate
}

/** Runs the built app outside Playwright, which cannot attach to one that opens no window. */
async function runDesktopUntilExit(
  userDataDir: string,
): Promise<{ code: number | null; stderr: string }> {
  const child = spawn(await resolveElectronBinaryPath(), resolveAppLaunchArguments(), {
    env: resolveAppLaunchEnvironment({ userDataDir, launchMode: 'offscreen' }),
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  })
  let stderr = ''
  child.stderr.on('data', chunk => {
    stderr += String(chunk)
  })
  const exited = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', code => resolve(code))
  })
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
  try {
    return { code: await exited, stderr }
  } finally {
    clearTimeout(timer)
  }
}

test.describe('Desktop single instance', () => {
  test('a second Desktop on the same profile exits and signals the first', async () => {
    const userDataDir = await createTestUserDataDir()
    const connectionFile = path.join(userDataDir, 'worker-control-surface.json')

    try {
      const { electronApp } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: false,
      })

      try {
        await electronApp.evaluate(({ app }) => {
          const state = globalThis as unknown as { __secondInstances?: number }
          state.__secondInstances = 0
          app.on('second-instance', () => {
            state.__secondInstances = (state.__secondInstances ?? 0) + 1
          })
        })
        const connectionBefore = await readFile(connectionFile, 'utf8')

        expect((await runDesktopUntilExit(userDataDir)).code).toBe(0)

        await expect
          .poll(async () =>
            electronApp.evaluate(
              () => (globalThis as unknown as { __secondInstances?: number }).__secondInstances,
            ),
          )
          .toBe(1)
        expect(await readFile(connectionFile, 'utf8')).toBe(connectionBefore)
      } finally {
        await electronApp.close()
      }
    } finally {
      await removePathWithRetry(userDataDir)
    }
  })

  test('a Desktop whose Worker does not start says so, ends, and leaves the profile free', async () => {
    const userDataDir = await createTestUserDataDir()
    // The Worker cannot publish its connection over a directory.
    const obstacle = path.join(userDataDir, 'worker-control-surface.json')

    try {
      await mkdir(obstacle)
      const failed = await runDesktopUntilExit(userDataDir)
      expect(failed.code).toBe(1)
      expect(failed.stderr).toContain('[opencove] OpenCove could not start: LocalWorkerStartError')

      const log = await readFile(path.join(userDataDir, 'logs', 'runtime-diagnostics.log'), 'utf8')
      const lines = log.split('\n').filter(line => line.includes('"startup-failed"'))
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0]).details).toMatchObject({ workerStart: 'exited' })
      expect(lines[0]).not.toContain(path.basename(userDataDir))

      await rmdir(obstacle)
      const { electronApp } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: false,
      })
      await electronApp.close()
    } finally {
      await removePathWithRetry(userDataDir)
    }
  })
})
