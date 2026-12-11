import { createServer } from 'node:http'
import { once } from 'node:events'
import { resolve } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { createIsolatedProcessEnv } from '../../scripts/lib/isolatedProcessEnvironment.mjs'
import { runCommand } from '../../src/platform/process/runCommand'
import {
  clearAndSeedWorkspace,
  createTestUserDataDir,
  launchApp,
  removePathWithRetry,
} from './workspace-canvas.helpers'
import {
  closeWebsiteTestServer,
  enableWebsiteWindowPolicy,
  readWebsiteRuntimeState,
} from './workspace-canvas.website-window.shared'

const nodeId = 'website-cli-node'

async function cli(userDataDir: string, args: string[]) {
  const execution = await runCommand(
    process.execPath,
    [resolve(__dirname, '../../out/cli/opencove.mjs'), ...args],
    resolve(__dirname, '../..'),
    {
      timeoutMs: 30_000,
      captureMaxBytes: 1024 * 1024,
      env: createIsolatedProcessEnv({ OPENCOVE_USER_DATA_DIR: userDataDir }),
    },
  )
  expect(execution.exitCode, execution.stderr).toBe(0)
  return JSON.parse(execution.stdout) as Record<string, unknown>
}

async function readLivePage(electronApp: ElectronApplication) {
  return await electronApp.evaluate(async ({ BrowserWindow }, targetNodeId) => {
    const manager = BrowserWindow.getAllWindows()[0]?.__opencoveWebsiteWindowManager
    const contents = manager?.runtimeByNodeId.get(targetNodeId)?.view?.webContents
    if (!contents || contents.isDestroyed()) {
      return null
    }
    return { url: contents.getURL(), title: contents.getTitle(), isLoading: contents.isLoading() }
  }, nodeId)
}

test.describe('Workspace Canvas - Website Window CLI', () => {
  test('website navigate changes the live page without a revert and website reload reaches it', async () => {
    test.setTimeout(90_000)
    const requests: Record<string, number> = {}
    const server = createServer((request, response) => {
      const path = request.url ?? '/'
      requests[path] = (requests[path] ?? 0) + 1
      if (path === '/redirect') {
        response.writeHead(302, { Location: '/b', 'Cache-Control': 'no-store' })
        response.end()
        return
      }
      if (path === '/flaky' && requests[path] === 1) {
        // The first load fails, so the page shows an error for the saved address.
        response.writeHead(503, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
        response.end('<!doctype html><title>Unavailable</title><body>Unavailable</body>')
        return
      }
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      response.end(`<!doctype html><title>Page ${path}</title><body>${path}</body>`)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    server.unref()
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to resolve website test server address')
    }
    const origin = `http://127.0.0.1:${address.port}`
    const userDataDir = await createTestUserDataDir()
    const { electronApp, window } = await launchApp({
      windowMode: 'offscreen',
      userDataDir,
      cleanupUserDataDir: false,
    })

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: nodeId,
            title: 'Preview',
            position: { x: 320, y: 120 },
            width: 900,
            height: 640,
            kind: 'website',
            task: { url: `${origin}/a`, pinned: false, sessionMode: 'shared', profileId: null },
          },
        ],
        { settings: { websiteWindowPolicy: { enabled: true } } },
      )
      const websiteNode = window.locator('.website-node').first()
      await expect(websiteNode).toBeVisible()
      await enableWebsiteWindowPolicy(window)
      await websiteNode.click({ position: { x: 320, y: 180 }, noWaitAfter: true })
      await expect
        .poll(async () => (await readWebsiteRuntimeState(electronApp, nodeId))?.lifecycle, {
          timeout: 30_000,
        })
        .toBe('active')
      await expect.poll(async () => (await readLivePage(electronApp))?.title).toBe('Page /a')

      const navigated = await cli(userDataDir, [
        'website',
        'navigate',
        '--node',
        'Preview',
        `${origin}/b`,
      ])
      expect(navigated).toMatchObject({
        changed: true,
        node: { id: nodeId, url: `${origin}/b` },
        applied: 1,
        warnings: [],
      })

      await expect
        .poll(async () => (await readLivePage(electronApp))?.title, { timeout: 15_000 })
        .toBe('Page /b')
      await expect(websiteNode.getByRole('textbox', { name: 'Enter URL' })).toHaveValue(
        `${origin}/b`,
      )
      // A revert would follow the live view's report of the finished load: wait for that load.
      await expect
        .poll(async () => {
          const page = await readLivePage(electronApp)
          return page ? { url: page.url, isLoading: page.isLoading } : null
        })
        .toEqual({ url: `${origin}/b`, isLoading: false })
      expect(await cli(userDataDir, ['website', 'get', '--node', nodeId])).toMatchObject({
        node: { data: { url: `${origin}/b` } },
      })
      expect((await readLivePage(electronApp))?.url).toBe(`${origin}/b`)

      const loadsBeforeReload = requests['/b'] ?? 0
      expect(await cli(userDataDir, ['website', 'reload', '--node', nodeId])).toMatchObject({
        changed: false,
        applied: 1,
      })
      await expect
        .poll(() => requests['/b'] ?? 0, { timeout: 15_000 })
        .toBeGreaterThan(loadsBeforeReload)
      expect(await cli(userDataDir, ['website', 'get', '--node', nodeId])).toMatchObject({
        node: { data: { url: `${origin}/b` } },
      })

      // A redirect back to the page it already shows: the saved address follows the page.
      expect(
        await cli(userDataDir, ['website', 'navigate', '--node', nodeId, `${origin}/redirect`]),
      ).toMatchObject({ changed: true, applied: 1 })
      await expect.poll(() => requests['/redirect'] ?? 0, { timeout: 15_000 }).toBe(1)
      await expect
        .poll(
          async () =>
            (
              (await cli(userDataDir, ['website', 'get', '--node', nodeId])) as {
                node: { data: { url: string } }
              }
            ).node.data.url,
          { timeout: 15_000 },
        )
        .toBe(`${origin}/b`)
      expect((await readLivePage(electronApp))?.url).toBe(`${origin}/b`)
      await expect(websiteNode.getByRole('textbox', { name: 'Enter URL' })).toHaveValue(
        `${origin}/b`,
      )

      // The saved address shows an error page; navigating to the same address loads it again.
      await cli(userDataDir, ['website', 'navigate', '--node', nodeId, `${origin}/flaky`])
      await expect.poll(() => requests['/flaky'] ?? 0, { timeout: 15_000 }).toBe(1)
      await expect
        .poll(async () => (await readLivePage(electronApp))?.isLoading, {
          timeout: 15_000,
        })
        .toBe(false)
      await expect.poll(async () => (await readLivePage(electronApp))?.title).toBe('Unavailable')
      expect(
        await cli(userDataDir, ['website', 'navigate', '--node', nodeId, `${origin}/flaky`]),
      ).toMatchObject({ changed: false, applied: 1 })
      await expect
        .poll(async () => (await readLivePage(electronApp))?.title, { timeout: 15_000 })
        .toBe('Page /flaky')
      expect(requests['/flaky']).toBe(2)
      expect(await cli(userDataDir, ['website', 'get', '--node', nodeId])).toMatchObject({
        node: { data: { url: `${origin}/flaky` } },
      })
    } finally {
      await electronApp.close()
      await closeWebsiteTestServer(server)
      await removePathWithRetry(userDataDir)
    }
  })
})
