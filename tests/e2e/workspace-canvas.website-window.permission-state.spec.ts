import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'
import { closeWebsiteTestServer } from './workspace-canvas.website-window.shared'

/** What a page finds when it only looks. */
interface PermissionView {
  camera: string
  microphone: string
  notifications: string
  geolocation: string
  /** The kinds of device it can name. The speakers come with the microphone and are left out. */
  labels: string[]
}
const NOTHING: PermissionView = {
  camera: 'denied',
  microphone: 'denied',
  notifications: 'denied',
  geolocation: 'denied',
  labels: [],
}

/** The frames of every page: one of another site, and one of this site that is sandboxed. */
const OTHER_SITE = 0
const SANDBOXED = 1

/** Runs `code` in the page of a node, or in one of its frames, as if a person had clicked there. */
async function runInPage<T>(
  electronApp: ElectronApplication,
  nodeId: string,
  code: string,
  frame?: number,
): Promise<T> {
  return (await electronApp.evaluate(
    async ({ BrowserWindow }, input) => {
      const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
      const main = manager.runtimeByNodeId.get(input.nodeId)!.view!.webContents.mainFrame
      const target = input.frame === undefined ? main : main.frames[input.frame]
      return await target.executeJavaScript(input.code, true)
    },
    { nodeId, code, frame },
  )) as T
}

const look = (electronApp: ElectronApplication, nodeId: string, frame?: number) =>
  runInPage<PermissionView>(electronApp, nodeId, 'look()', frame)

/** Starts a request and does not wait for its answer. */
const ask = (electronApp: ElectronApplication, nodeId: string, request: string, frame?: number) =>
  runInPage(electronApp, nodeId, `void (async () => { window.result = await ${request} })()`, frame)

/** Resolves when the page and its frame are there again: code sent to a page that goes away hangs. */
async function reload(electronApp: ElectronApplication, nodeId: string): Promise<void> {
  await electronApp.evaluate(async ({ BrowserWindow }, id) => {
    const manager = BrowserWindow.getAllWindows()[0].__opencoveWebsiteWindowManager
    const contents = manager.runtimeByNodeId.get(id)!.view!.webContents
    const loaded = new Promise<void>(done => contents.once('did-finish-load', () => done()))
    contents.reload()
    await loaded
  }, nodeId)
}

const question = (page: Page, nodeId: string) =>
  page.locator(`.react-flow__node[data-id="${nodeId}"] .website-node__permission`)

test.describe('Website permission state', () => {
  test('a page reads what a person allowed, and only where and for whom it was allowed', async () => {
    // Two host names of one server are two sites.
    const server = createServer((request, response) => {
      const port = (request.socket.address() as { port: number }).port
      // Without `allow` Chromium itself says no to a frame, and the app is never asked.
      const allow = 'allow="camera; microphone; geolocation; notifications"'
      const frames =
        request.url === '/'
          ? `<iframe ${allow} src="http://localhost:${port}/frame"></iframe>
             <iframe ${allow} sandbox="allow-scripts" src="/frame"></iframe>`
          : ''
      response.writeHead(200, { 'Content-Type': 'text/html' })
      response.end(`<!doctype html><title>Permissions</title><script>
        window.atLoad = Notification.permission
        async function look() {
          const view = {}
          for (const name of ['camera', 'microphone', 'notifications', 'geolocation']) {
            view[name] = (await navigator.permissions.query({ name })).state
          }
          const devices = await navigator.mediaDevices.enumerateDevices()
          const kinds = devices.filter(device => device.label).map(device => device.kind)
          return { ...view, labels: [...new Set(kinds)].filter(kind => kind !== 'audiooutput') }
        }
      </script>${frames}`)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as { port: number }
    const { electronApp, window: page } = await launchApp({ fakeMediaDevices: true })
    const answer = (nodeId: string, button: 'Allow' | 'Deny') =>
      question(page, nodeId).getByRole('button', { name: button }).click()

    try {
      const node = (id: string, x: number, sessionMode: 'shared' | 'incognito') => ({
        id,
        title: id,
        position: { x, y: 80 },
        width: 360,
        height: 300,
        kind: 'website' as const,
        task: { url: `http://127.0.0.1:${port}/`, pinned: true, sessionMode, profileId: null },
      })
      const policy = {
        enabled: true,
        maxActiveCount: 3,
        discardAfterMinutes: 20,
        keepAliveHosts: [],
      }
      const nodes = [
        node('site', 0, 'shared'),
        node('private', 380, 'incognito'),
        node('private-2', 760, 'incognito'),
      ]
      await clearAndSeedWorkspace(page, nodes, { settings: { websiteWindowPolicy: policy } })
      await page.evaluate(
        async input => {
          const { websiteWindow } = window.opencoveApi
          await websiteWindow.configurePolicy({ policy: input.policy })
          for (const { id, task } of input.nodes) {
            await websiteWindow.activate({ nodeId: id, ...task })
          }
        },
        { policy, nodes },
      )
      for (const { id } of nodes) {
        await expect
          .poll(() => runInPage(electronApp, id, 'typeof look').catch(() => null))
          .toBe('function')
        expect(await look(electronApp, id)).toEqual(NOTHING)
      }

      // Allowed for now: true for this page, for this device, until the page is gone.
      const site = question(page, 'site')
      await ask(electronApp, 'site', 'navigator.mediaDevices.getUserMedia({ audio: true })')
      await expect(site).toContainText(`http://127.0.0.1:${port} · Microphone`)
      await site.getByRole('checkbox').click()
      await answer('site', 'Allow')
      await expect
        .poll(() => look(electronApp, 'site'))
        .toEqual({ ...NOTHING, microphone: 'granted', labels: ['audioinput'] })
      expect(await look(electronApp, 'site', OTHER_SITE)).toEqual(NOTHING)
      expect(await look(electronApp, 'site', SANDBOXED)).toEqual(NOTHING)
      await reload(electronApp, 'site')
      expect(await look(electronApp, 'site')).toEqual(NOTHING)

      // Remembered: true for the site, also after a reload, and already while the page loads.
      await ask(electronApp, 'site', 'Notification.requestPermission()')
      await expect(site).toContainText('Notifications')
      await site.getByRole('checkbox').click()
      await answer('site', 'Allow')
      await expect
        .poll(() => look(electronApp, 'site'))
        .toEqual({ ...NOTHING, notifications: 'granted' })
      await reload(electronApp, 'site')
      expect(await runInPage(electronApp, 'site', 'window.atLoad')).toBe('granted')
      // Not for the frame of another site, and not in a private window.
      expect(await look(electronApp, 'site', OTHER_SITE)).toEqual(NOTHING)
      expect(await look(electronApp, 'private')).toEqual(NOTHING)

      // Electron tells the address of a frame, not its origin. A sandboxed page has the address of
      // the allowed site, and an empty frame of another site has none: neither is that site.
      await ask(electronApp, 'site', 'Notification.requestPermission()', SANDBOXED)
      await expect(site).toContainText(`http://127.0.0.1:${port} · Notifications`)
      await expect(site.getByRole('checkbox')).toHaveCount(0)
      await answer('site', 'Allow')
      await expect(site).toHaveCount(0)
      expect((await look(electronApp, 'site', SANDBOXED)).notifications).toBe('denied')
      await ask(
        electronApp,
        'site',
        `document.body.appendChild(document.createElement('iframe'))
          .contentWindow.Notification.requestPermission()`,
        OTHER_SITE,
      )
      await expect(site).toContainText(`http://localhost:${port} · Notifications`)
      await answer('site', 'Deny')
      await expect(site).toHaveCount(0)

      await ask(
        electronApp,
        'site',
        'new Promise(done => navigator.geolocation.getCurrentPosition(done, done))',
      )
      await expect(site).toContainText('Location')
      await answer('site', 'Deny')
      await expect(site).toHaveCount(0)
      expect((await look(electronApp, 'site')).geolocation).toBe('denied')

      // A private window keeps no answer, says so, and does not share it with the next one.
      await ask(electronApp, 'private', 'navigator.mediaDevices.getUserMedia({ video: true })')
      await expect(question(page, 'private')).toContainText('Camera')
      await expect(question(page, 'private').getByRole('checkbox')).toHaveCount(0)
      await answer('private', 'Allow')
      await expect
        .poll(() => look(electronApp, 'private'))
        .toEqual({ ...NOTHING, camera: 'granted', labels: ['videoinput'] })
      expect(await look(electronApp, 'private-2')).toEqual(NOTHING)
    } finally {
      await electronApp.close()
      await closeWebsiteTestServer(server)
    }
  })
})
