import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import type { SetWebsiteWindowBoundsInput } from '../../src/shared/contracts/dto/websiteWindow'
import { clearAndSeedWorkspace, launchApp, readCanvasViewport } from './workspace-canvas.helpers'
import { photographWindow, type Area } from './workspace-canvas.screenPhoto'
import {
  closeWebsiteTestServer,
  enableWebsiteWindowPolicy,
  readWebsiteRuntimeState,
} from './workspace-canvas.website-window.shared'

const NODE_ID = 'website-under-sidebar'
/** A colour that the app itself does not use. */
const PAGE_COLOUR: [number, number, number] = [255, 0, 255]
/** How far the page goes under the sidebar, as a share of what the canvas keeps live. */
const MOVES = [0.1, 0.9, 0.3, 0.7, 0.05, 1, 0.5, 0.2, 0.8, 0.4]

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function waitUntil(isDone: () => Promise<boolean>, timeoutMs: number): Promise<void> {
  for (const end = Date.now() + timeoutMs; Date.now() < end && !(await isDone()); ) {
    await pause(50)
  }
}

/** The places that the window itself knows. */
async function readLayout(window: Page): Promise<{ sidebar: Area; canvas: Area; page: Area }> {
  const [sidebar, canvas, page] = await Promise.all(
    ['.workspace-sidebar', '.workspace-main', '.website-node__viewport'].map(selector =>
      window.locator(selector).boundingBox(),
    ),
  )
  if (!sidebar || !canvas || !page) {
    throw new Error('The sidebar, the canvas or the page has no place in the window.')
  }
  return { sidebar, canvas, page }
}

/**
 * The window beside the Dock and the menu bar. The first start of a machine can give the window the
 * whole display after this, so the caller asks again until a photograph shows it.
 */
const placeAppWindow = (electronApp: ElectronApplication) =>
  electronApp.evaluate(({ BrowserWindow, screen }) => {
    const { x, y, width, height } = screen.getPrimaryDisplay().workArea
    const win = BrowserWindow.getAllWindows()[0]
    win.setBounds({ x, y, width: Math.min(width, 1280), height: Math.min(height, 820) })
    win.moveTop()
  })

const placePage = (appWindow: Page, input: SetWebsiteWindowBoundsInput) =>
  appWindow.evaluate(place => window.opencoveApi.websiteWindow.setBounds(place), input)

/** Gives the native page a click at a place of the window, as macOS does. */
const clickNativePage = (electronApp: ElectronApplication, at: { x: number; y: number }) =>
  electronApp.evaluate(
    ({ BrowserWindow }, { x, y, nodeId }) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { hostView, view } = win.__opencoveWebsiteWindowManager.runtimeByNodeId.get(nodeId)!
      const [content, host, page] = [
        win.getContentBounds(),
        hostView!.getBounds(),
        view!.getBounds(),
      ]
      const place = {
        x: Math.round(x - host.x - page.x),
        y: Math.round(y - host.y - page.y),
        globalX: Math.round(x + content.x),
        globalY: Math.round(y + content.y),
      }
      view!.webContents.sendInputEvent({ type: 'mouseMove', ...place })
      for (const type of ['mouseDown', 'mouseUp'] as const) {
        view!.webContents.sendInputEvent({ type, button: 'left', clickCount: 1, ...place })
      }
    },
    { ...at, nodeId: NODE_ID },
  )

/** Lets the Control key go down or up in the page, as if it had the keyboard. */
const pressControl = (electronApp: ElectronApplication, type: 'keyDown' | 'keyUp') =>
  electronApp.evaluate(
    ({ BrowserWindow }, [nodeId, keyType]) => {
      const win = BrowserWindow.getAllWindows()[0]
      const { view } = win.__opencoveWebsiteWindowManager.runtimeByNodeId.get(nodeId)!
      view!.webContents.sendInputEvent({
        type: keyType,
        keyCode: 'Control',
        modifiers: keyType === 'keyDown' ? ['control'] : [],
      })
    },
    [NODE_ID, type] as const,
  )

/** What the app and the page saw of the clicks. The first call starts to count. */
const countClicks = (electronApp: ElectronApplication) =>
  electronApp.evaluate(async ({ BrowserWindow }, nodeId) => {
    const win = BrowserWindow.getAllWindows()[0]
    const { view } = win.__opencoveWebsiteWindowManager.runtimeByNodeId.get(nodeId)!
    const count = `if (window.clicksSeen === undefined) {
      window.clicksSeen = { mousedown: 0, contextmenu: 0 }
      for (const type of ['mousedown', 'contextmenu']) {
        window.addEventListener(type, () => { window.clicksSeen[type] += 1 }, { capture: true })
      }
    }
    window.clicksSeen`
    const [app, page] = await Promise.all(
      [win.webContents, view!.webContents].map(each => each.executeJavaScript(count)),
    )
    return { app: app.mousedown, page: page.mousedown, appMenus: app.contextmenu }
  }, NODE_ID)

/** `area` without its edge, where rounded corners and half pixels mix two colours. */
const inside = ({ x, y, width, height }: Area, edge: number): Area => ({
  x: x + edge,
  y: y + edge,
  width: width - 2 * edge,
  height: height - 2 * edge,
})

async function saveAttachment(name: string, contentType: string, body: Buffer | string) {
  const file = test.info().outputPath(name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, body)
  await test.info().attach(name, { path: file, contentType })
}

/**
 * The page colour as this display shows it: a colour profile may move it a little, everywhere the
 * same. A blocked capture gives a picture without the app window, and something on top of the
 * window gives a picture with a hole: both end the test here.
 */
async function photographKnownColour(electronApp: ElectronApplication, window: Page) {
  await window.evaluate(colour => {
    const cover = document.createElement('div')
    cover.id = 'known-colour'
    cover.style.cssText = `position:fixed;inset:0;z-index:2147483647;background:rgb(${colour})`
    document.body.append(cover)
  }, PAGE_COLOUR.join())
  const lookAtMiddle = async () => {
    await placeAppWindow(electronApp)
    const { sidebar, canvas } = await readLayout(window)
    const covered = inside(
      { ...canvas, x: sidebar.x, width: canvas.x + canvas.width - sidebar.x },
      4,
    )
    const photo = await photographWindow(electronApp)
    const colour = photo.colourAt(covered.x + covered.width / 2, covered.y + covered.height / 2)
    const isPageColour = Math.hypot(...colour.map((value, i) => value - PAGE_COLOUR[i])) < 130
    return { photo, colour, covered, isPageColour, share: photo.find(colour, covered).share }
  }

  let look = await lookAtMiddle()
  const isProven = () => look.isPageColour && look.share > 0.99
  await waitUntil(async () => {
    look = isProven() ? look : await lookAtMiddle()
    return isProven()
  }, 10_000)
  if (!isProven()) {
    await saveAttachment('known-colour.png', 'image/png', look.photo.png)
    throw new Error(
      'The picture of the screen does not show the app window, so it can prove nothing: ' +
        `expected rgb(${PAGE_COLOUR}) everywhere, found rgb(${look.colour}) on ` +
        `${Math.round(look.share * 100)}% of the window. See known-colour.png. ` +
        `Permission to capture the screen: ${look.photo.access}.`,
    )
  }

  await window.evaluate(() => document.getElementById('known-colour')?.remove())
  await expect
    .poll(async () => (await photographWindow(electronApp)).find(look.colour, look.covered).share)
    .toBe(0)
  return look.colour
}

test.describe('Workspace Canvas - Website Window', () => {
  test.skip(process.platform !== 'darwin', 'macOS clips native views in its own way')
  test('the page never paints over the sidebar', async () => {
    const [red, green, blue] = PAGE_COLOUR
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(
        `<!doctype html><title>Colour</title><style>html{background:rgb(${red},${green},${blue})}</style>`,
      )
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as { port: number }
    // Only a window that is on the display can be photographed there.
    const { electronApp, window } = await launchApp({ windowMode: 'inactive' })

    const records: Record<string, unknown>[] = []
    try {
      await placeAppWindow(electronApp)
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: NODE_ID,
            title: NODE_ID,
            position: { x: 140, y: 100 },
            width: 640,
            height: 480,
            kind: 'website',
            task: {
              url: `http://127.0.0.1:${port}`,
              pinned: false,
              sessionMode: 'shared',
              profileId: null,
            },
          },
        ],
        {
          settings: {
            canvasInputMode: 'trackpad',
            isPrimarySidebarCollapsed: false,
            websiteWindowPolicy: { enabled: true },
          },
        },
      )
      const colour = await photographKnownColour(electronApp, window)

      await enableWebsiteWindowPolicy(window)
      await window
        .locator('.website-node')
        .click({ position: { x: 320, y: 240 }, noWaitAfter: true })

      const faults: string[] = []
      /** Waits for the page to be where `page` is, looks at the screen, and writes down both. */
      const check = async (step: string, page: Area): Promise<void> => {
        const { sidebar, canvas } = await readLayout(window)
        // A small display leaves no room for all of the page.
        const right = Math.min(page.x + page.width, canvas.x + canvas.width)
        const bottom = Math.min(page.y + page.height, canvas.y + canvas.height)
        const visible = { ...page, x: canvas.x, width: right - canvas.x, height: bottom - page.y }
        const readMain = () => readWebsiteRuntimeState(electronApp, NODE_ID)
        // One fault proves it. After that only how often it happens is of interest.
        const patience = faults.length === 0 ? 5_000 : 1_000
        await waitUntil(async () => {
          const main = await readMain()
          return (
            main?.hostVisible === true &&
            Math.abs((main.hostBounds?.x ?? NaN) + (main.viewBounds?.x ?? NaN) - page.x) < 2
          )
        }, patience)
        // Let the display show the last move: a picture of the frame before it proves nothing.
        await pause(150)

        const edge = Math.min(16, visible.width / 4)
        const beside = { ...sidebar, width: sidebar.width - 1 }
        let photo = await photographWindow(electronApp)
        const isGood = () =>
          photo.find(colour, beside).share === 0 &&
          photo.find(colour, inside(visible, edge)).share > 0.98
        await waitUntil(async () => {
          photo = isGood() ? photo : await photographWindow(electronApp)
          return isGood()
        }, patience)

        const overSidebar = photo.find(colour, beside)
        records.push({
          step,
          zoom: (await readCanvasViewport(window)).zoom,
          sidebar,
          canvas,
          page,
          main: await readMain(),
          pagePixelsOverSidebar: overSidebar,
          pagePixelsInItsPlace: photo.find(colour, inside(visible, edge)),
        })
        if (!isGood()) {
          faults.push(
            overSidebar.left === null
              ? `${step}: the page is not on the screen`
              : `${step}: the page starts at ${overSidebar.left}, the sidebar ends at ${canvas.x}`,
          )
          await saveAttachment(`${step}.png`, 'image/png', photo.png)
        }
      }

      const pane = await window.locator('.workspace-canvas .react-flow__pane').boundingBox()
      await window.mouse.move(pane!.x + pane!.width - 40, pane!.y + 40)
      for (const zoomSteps of [0, 2]) {
        for (let step = 0; step < zoomSteps; step += 1) {
          await window.locator('.react-flow__controls-zoomout').dispatchEvent('click')
          await pause(400)
        }
        const zoom = (await readCanvasViewport(window)).zoom.toFixed(2)
        for (const [index, share] of MOVES.entries()) {
          const { canvas, page } = await readLayout(window)
          // A page whose middle is more than 80% off the middle of the canvas becomes a picture.
          const furthest = page.width / 2 - canvas.width / 10 - 10
          const target = canvas.x - share * furthest
          await window.mouse.wheel(page.x - target, 0)
          await waitUntil(
            async () => Math.abs((await readLayout(window)).page.x - target) < 2,
            5_000,
          )
          const moved = (await readLayout(window)).page
          expect(moved.x).toBeLessThan(canvas.x - 2)
          await check(`zoom-${zoom}-move-${index + 1}`, moved)
        }
      }

      // Electron leaves out its rounded clip below 32 points. The canvas releases a page that is
      // this far out, so main is asked for the place itself.
      const { canvas, page } = await readLayout(window)
      const strip = { ...page, x: canvas.x + 20 - page.width }
      await placePage(window, {
        nodeId: NODE_ID,
        bounds: { ...strip, x: canvas.x, width: 20 },
        viewportBounds: strip,
        canvasZoom: (await readCanvasViewport(window)).zoom,
      })
      await check('strip-of-20-points', strip)

      expect(records).toHaveLength(2 * MOVES.length + 1)
      expect(faults, 'See numbers.json and the pictures.').toEqual([])

      // The native view of the page still lies under the sidebar, and the system gives it the mouse.
      await placePage(window, {
        nodeId: NODE_ID,
        bounds: { ...page, x: canvas.x, width: page.x + page.width - canvas.x },
        viewportBounds: page,
        canvasZoom: (await readCanvasViewport(window)).zoom,
      })
      await expect
        .poll(async () => {
          const main = await readWebsiteRuntimeState(electronApp, NODE_ID)
          return Math.abs((main?.hostBounds?.x ?? NaN) + (main?.viewBounds?.x ?? NaN) - page.x)
        })
        .toBeLessThan(2)
      const middle = page.y + page.height / 2
      expect(await countClicks(electronApp)).toEqual({ app: 0, page: 0, appMenus: 0 })
      await clickNativePage(electronApp, { x: canvas.x - 20, y: middle })
      await expect.poll(() => countClicks(electronApp)).toEqual({ app: 1, page: 0, appMenus: 0 })
      // The page sees its clicks in order: one that came too late for the line above shows here.
      await clickNativePage(electronApp, { x: canvas.x + 20, y: middle })
      await expect.poll(() => countClicks(electronApp)).toEqual({ app: 1, page: 1, appMenus: 0 })
      // A click with Control is a right click on macOS.
      await pressControl(electronApp, 'keyDown')
      await clickNativePage(electronApp, { x: canvas.x - 20, y: middle })
      await pressControl(electronApp, 'keyUp')
      await expect.poll(() => countClicks(electronApp)).toEqual({ app: 2, page: 1, appMenus: 1 })
    } finally {
      await saveAttachment('numbers.json', 'application/json', JSON.stringify(records, null, 2))
      await electronApp.close()
      await closeWebsiteTestServer(server)
    }
  })
})
