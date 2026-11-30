import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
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

        const second = spawn(await resolveElectronBinaryPath(), resolveAppLaunchArguments(), {
          env: resolveAppLaunchEnvironment({ userDataDir, launchMode: 'offscreen' }),
          stdio: 'ignore',
          windowsHide: true,
        })
        const exited = new Promise<number | null>((resolve, reject) => {
          second.once('error', reject)
          second.once('exit', code => resolve(code))
        })
        const timer = setTimeout(() => second.kill('SIGKILL'), 15_000)
        try {
          expect(await exited).toBe(0)
        } finally {
          clearTimeout(timer)
        }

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
})
