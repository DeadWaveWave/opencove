import type { ConfigureWebsiteWindowPolicyInput } from '../../src/shared/contracts/dto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import { launchApp, seedWorkspaceState, testWorkspacePath } from './workspace-canvas.helpers'
import {
  closeWebsiteTestServer,
  enableWebsiteWindowPolicy,
  readWebsiteRuntimeState,
} from './workspace-canvas.website-window.shared'

const NODE_ID = 'website-project-switch'

async function seedWebsiteProjects(window: Page, url: string): Promise<void> {
  await seedWorkspaceState(window, {
    activeWorkspaceId: 'website-project-a',
    workspaces: [
      {
        id: 'website-project-a',
        name: 'website-project-a',
        path: testWorkspacePath,
        nodes: [
          {
            id: NODE_ID,
            title: 'Review page',
            position: { x: 40, y: 60 },
            // Narrow enough that the action bar does not cover the close button.
            width: 340,
            height: 300,
            kind: 'website',
            task: { url, pinned: false, sessionMode: 'shared', profileId: null },
          },
        ],
      },
      { id: 'website-project-b', name: 'website-project-b', path: testWorkspacePath, nodes: [] },
    ],
    settings: { websiteWindowPolicy: { enabled: true } },
  })
  await expect(window.locator('.website-node')).toBeVisible()
  await enableWebsiteWindowPolicy(window)
  const point = await window.locator('.website-node__viewport').evaluate(element => {
    const rect = element.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height / 2
    if (!element.contains(document.elementFromPoint(x, y))) {
      throw new Error('Website activation point is outside the visible placeholder')
    }
    return { x, y }
  })
  await window.mouse.click(point.x, point.y)
}

async function expectActive(electronApp: ElectronApplication, window: Page): Promise<void> {
  await expect
    .poll(() => readWebsiteRuntimeState(electronApp, NODE_ID))
    .toMatchObject({
      lifecycle: 'active',
      hostAttachedToWindow: true,
    })
  // The native host must follow the newly mounted placeholder, not retain stale geometry.
  await expect
    .poll(async () => {
      const state = await readWebsiteRuntimeState(electronApp, NODE_ID)
      const rect = await window.locator('.website-node__viewport').boundingBox()
      const bounds = state?.hostBounds
      return Boolean(
        rect &&
        bounds &&
        bounds.width > 0 &&
        bounds.height > 0 &&
        Math.abs(bounds.x - rect.x) <= 2 &&
        Math.abs(bounds.y - rect.y) <= 2 &&
        Math.abs(bounds.width - rect.width) <= 2 &&
        Math.abs(bounds.height - rect.height) <= 2,
      )
    })
    .toBe(true)
}

async function switchViaCommandCenter(window: Page, project: string): Promise<void> {
  await window.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+P`)
  const input = window.getByTestId('command-center-input')
  await expect(input).toBeFocused()
  await input.fill(project)
  await input.press('Enter')
  await expect(window.getByTestId('command-center')).toBeHidden()
  await expect(window.getByTestId('app-header-command-center')).toContainText(project)
}

test.describe('Website native presentation ownership', () => {
  test('releases a failed page on project switch and resumes on return without a click', async () => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const address = probe.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing probe address')
    }
    await closeWebsiteTestServer(probe)
    const { electronApp, window } = await launchApp({ deviceScaleFactor: 2 })
    try {
      await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(800, 600),
      )
      await seedWebsiteProjects(window, `http://127.0.0.1:${address.port}/index.html`)
      await expectActive(electronApp, window)
      await window.getByTestId('workspace-item-website-project-b').click()
      await expect(window.locator('.website-node')).toHaveCount(0)
      await expect
        .poll(() => readWebsiteRuntimeState(electronApp, NODE_ID))
        .toMatchObject({
          lifecycle: 'warm',
          hostAttachedToWindow: false,
        })
      await window.getByTestId('workspace-item-website-project-a').click()
      await expectActive(electronApp, window)
      const commands = await electronApp.evaluateHandle(({ BrowserWindow }) => {
        const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
        const calls: string[] = []
        const deactivate = manager.deactivate.bind(manager)
        const close = manager.close.bind(manager)
        manager.deactivate = (nodeId: string) => {
          calls.push('deactivate')
          deactivate(nodeId)
        }
        manager.close = (nodeId: string) => {
          calls.push('close')
          close(nodeId)
        }
        return calls
      })
      await window.locator('.website-node__close').click()
      await expect(window.locator('.website-node')).toHaveCount(0)
      await expect.poll(() => readWebsiteRuntimeState(electronApp, NODE_ID)).toBeNull()
      expect(await commands.jsonValue()).toEqual(['close'])
    } finally {
      await electronApp.close()
    }
  })

  test('orders rapid A to B to A release and resume, including the occluding project switcher', async () => {
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end('<!doctype html><title>Live review</title><p>Retained page</p>')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing server address')
    }
    const { electronApp, window } = await launchApp({ deviceScaleFactor: 2 })
    try {
      await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(800, 600),
      )
      await seedWebsiteProjects(window, `http://127.0.0.1:${address.port}/index.html`)
      await expectActive(electronApp, window)
      await expect
        .poll(() =>
          electronApp.evaluate(
            ({ BrowserWindow }, nodeId) =>
              BrowserWindow.getAllWindows()[0]
                .__opencoveWebsiteWindowManager.runtimeByNodeId.get(nodeId)
                ?.view?.webContents.getTitle(),
            NODE_ID,
          ),
        )
        .toBe('Live review')
      const cdp = await window.context().newCDPSession(window)
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-reduced-motion', value: 'reduce' },
          { name: 'prefers-reduced-transparency', value: 'reduce' },
        ],
      })
      await window.getByTestId('workspace-item-website-project-b').click()
      // Do not wait for the warm IPC event before mounting A again.
      await window.getByTestId('workspace-item-website-project-a').click()
      await expectActive(electronApp, window)
      await switchViaCommandCenter(window, 'website-project-b')
      await expect(window.locator('.website-node')).toHaveCount(0)
      await expect
        .poll(() => readWebsiteRuntimeState(electronApp, NODE_ID))
        .toMatchObject({
          lifecycle: 'warm',
          hostAttachedToWindow: false,
        })
      await switchViaCommandCenter(window, 'website-project-a')
      await expectActive(electronApp, window)
    } finally {
      await electronApp.close()
      await closeWebsiteTestServer(server)
    }
  })

  test('a remembered permission answer ends the question across project switch and reload', async () => {
    let visits = 0
    const server = createServer((request, response) => {
      visits += request.url === '/' ? 1 : 0
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end(`<!doctype html><title>visit ${visits}: asking</title><script>
        navigator.storage.persist().then(granted => { document.title = 'visit ${visits}: ' + granted })
      </script>`)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing server address')
    }
    const { electronApp, window } = await launchApp()
    const expectTitle = (title: string) =>
      expect
        .poll(() =>
          electronApp.evaluate(
            ({ BrowserWindow }, nodeId) =>
              BrowserWindow.getAllWindows()[0]
                .__opencoveWebsiteWindowManager.runtimeByNodeId.get(nodeId)
                ?.view?.webContents.getTitle(),
            NODE_ID,
          ),
        )
        .toBe(title)
    // The live page is a native view above the DOM: what lies behind it only a test can click.
    const expectAbovePage = (element: Locator) =>
      expect
        .poll(async () => {
          const state = await readWebsiteRuntimeState(electronApp, NODE_ID)
          const box = await element.boundingBox()
          return {
            pageVisible: state?.hostVisible ?? null,
            abovePage: box && state?.hostBounds && box.y + box.height <= state.hostBounds.y + 1,
          }
        })
        .toEqual({ pageVisible: true, abovePage: true })
    try {
      await seedWebsiteProjects(window, `http://127.0.0.1:${address.port}/`)
      const prompt = window.locator('.website-node__permission')
      await expect(prompt).toContainText('Keep its data on this computer')
      await expectTitle('visit 1: asking')
      await expect(prompt.getByRole('checkbox')).toBeChecked()
      await expectAbovePage(prompt)
      await prompt.getByRole('button', { name: 'Allow' }).click()
      await expect(prompt).toHaveCount(0)
      await expectTitle('visit 1: true')

      await window.getByTestId('workspace-item-website-project-b').click()
      await expect(window.locator('.website-node')).toHaveCount(0)
      await window.getByTestId('workspace-item-website-project-a').click()
      await expectActive(electronApp, window)
      await expect(prompt).toHaveCount(0)

      await window.locator('.website-node').getByRole('button', { name: 'Reload' }).click()
      await expectTitle('visit 2: true')
      await expect(prompt).toHaveCount(0)

      // The lists of the browser tools lie above the page too, and the page gets its place back.
      const panel = window.locator('.website-node__panel')
      const history = window.locator('.website-node').getByRole('button', { name: 'History' })
      await history.click()
      await expect(panel).toContainText('visit 1')
      await expectAbovePage(panel)
      await history.click()
      await expect(panel).toHaveCount(0)
      await expectActive(electronApp, window)
    } finally {
      await electronApp.close()
      await closeWebsiteTestServer(server)
    }
  })

  test('parks the native view when the host renderer reloads', async () => {
    const probe = createServer()
    probe.listen(0, '127.0.0.1')
    await once(probe, 'listening')
    const address = probe.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing probe address')
    }
    await closeWebsiteTestServer(probe)
    const { electronApp, window } = await launchApp({ deviceScaleFactor: 2 })
    try {
      await electronApp.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0].setContentSize(800, 600),
      )
      await seedWebsiteProjects(window, `http://127.0.0.1:${address.port}/index.html`)
      await expectActive(electronApp, window)
      // Startup briefly synchronizes the disabled default policy before hydration.
      // Keep this test's enabled policy across reload so that cold disposal cannot
      // mask the renderer-document release we are testing.
      await electronApp.evaluate(({ BrowserWindow }) => {
        const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
        const configurePolicy = manager.configurePolicy.bind(manager)
        manager.configurePolicy = (payload: ConfigureWebsiteWindowPolicyInput) =>
          configurePolicy({ policy: { ...payload.policy, enabled: true } })
      })
      await window.reload()
      await expect(window.locator('.website-node')).toBeVisible()
      await expect
        .poll(() => readWebsiteRuntimeState(electronApp, NODE_ID))
        .toMatchObject({
          lifecycle: 'warm',
          hostAttachedToWindow: false,
        })
    } finally {
      await electronApp.close()
    }
  })
})
