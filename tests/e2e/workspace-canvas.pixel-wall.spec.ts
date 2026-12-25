import { createServer } from 'node:http'
import { once } from 'node:events'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, readCanvasViewport } from './workspace-canvas.helpers'
import {
  PIXEL_EFFECTS_ENABLED,
  changePixelAppearance,
  setBackgroundStyle,
  setPixelEffect,
} from './workspace-canvas.pixel-effects.helpers'
import {
  expectAnimatedWall,
  expectPaintedWall,
  expectStillWall,
  readWallProbe,
} from './workspace-canvas.pixel-wall.helpers'
import { wheelToZoom } from './workspace-canvas.zoom.helpers'
import {
  closeWebsiteTestServer,
  enableWebsiteWindowPolicy,
  readWebsiteRuntimeState,
} from './workspace-canvas.website-window.shared'

type LoseContextWindow = Window & { __wallLoseContext?: WEBGL_lose_context | null }

/**
 * Sets the focus main tells the renderer, over the same channel `broadcastWindowFocus` uses.
 * Real OS focus changes on a CI runner cannot reach the wall: it follows this seam, not the OS.
 */
async function broadcastMainFocus(electronApp: ElectronApplication, isFocused: boolean) {
  await electronApp.evaluate(
    ({ BrowserWindow }, state) => {
      BrowserWindow.getAllWindows()[0]?.webContents.send('window-chrome:focus-changed', state)
    },
    { isFocused },
  )
}

/** Plays main's own `minimize` event, so `broadcastWindowFocus` itself sends the IPC. */
async function emitMainMinimize(electronApp: ElectronApplication) {
  await electronApp.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0]?.emit('minimize')
  })
}

async function useRealWallFocus(window: Page) {
  await window.evaluate(() => {
    window.__opencovePixelWallRealFocus = true
  })
}

/** Waits for the one still frame after a state change, then counts frames over `ms`. */
async function framesAfterSettling(window: Page, ms: number) {
  let previous = -1
  await expect
    .poll(
      async () => {
        const frames = (await readWallProbe(window))?.frames ?? 0
        const settled = frames === previous
        previous = frames
        return settled
      },
      { intervals: [300] },
    )
    .toBe(true)
  return await framesAfter(window, ms)
}

async function framesAfter(window: Page, ms: number) {
  const before = (await readWallProbe(window))?.frames ?? 0
  await window.waitForTimeout(ms)
  return ((await readWallProbe(window))?.frames ?? 0) - before
}

async function seed(window: Page) {
  await window.emulateMedia({ reducedMotion: 'no-preference' })
  await clearAndSeedWorkspace(
    window,
    [
      {
        id: 'wall-note',
        title: 'Wall context',
        kind: 'note',
        position: { x: 260, y: 200 },
        width: 320,
        height: 220,
        task: { text: 'The wall sits under every window.' },
      },
    ],
    { settings: { uiTheme: 'dark', ...PIXEL_EFFECTS_ENABLED, language: 'en' } },
  )
}

async function readFallbackPixels(window: Page) {
  return await window.locator('.workspace-pixel-wall__surface--2d').evaluate(element => {
    const canvas = element as HTMLCanvasElement
    if (canvas.width === 0 || canvas.height === 0) {
      return 0
    }
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let painted = 0
    for (let index = 0; index < data.length; index += 16) {
      if (data[index]! + data[index + 1]! + data[index + 2]! > 0) {
        painted++
      }
    }
    return painted
  })
}

async function animatedFramesAfter(window: Page, ms: number) {
  const before = (await readWallProbe(window))?.animated ?? 0
  await window.waitForTimeout(ms)
  return ((await readWallProbe(window))?.animated ?? 0) - before
}

test.describe('Workspace Canvas - Pixel Wall', () => {
  test('paints the wall, shows a still wall while the GPU context is lost and returns after restore', async ({
    browserName,
  }, testInfo) => {
    void browserName
    const { electronApp, window } = await launchApp()
    try {
      await seed(window)
      await expectPaintedWall(window)
      const wall = window.getByTestId('workspace-pixel-wall')
      const renderer = await wall.getAttribute('data-cove-wall-renderer')
      testInfo.annotations.push({ type: 'pixel-wall-renderer', description: renderer ?? '' })
      // Ambient motion progresses even when an unfocused runner delivers frames slowly.
      await expectAnimatedWall(window, testInfo)
      await testInfo.attach('pixel-wall', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })

      if (renderer !== 'webgl') {
        // Software rendering only: the Canvas 2D wall paints and animates instead.
        await expect(window.locator('.workspace-pixel-wall__surface--2d')).toBeVisible()
        await expect.poll(() => readFallbackPixels(window)).toBeGreaterThan(100)
        return
      }

      await expect(window.locator('.workspace-pixel-wall__surface--2d')).toBeHidden()
      await window.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>(
          '.workspace-pixel-wall__surface--gl',
        )
        const extension = canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context') ?? null
        ;(window as LoseContextWindow).__wallLoseContext = extension
        extension?.loseContext()
      })
      await expect(wall).toHaveAttribute('data-cove-wall-state', 'lost')
      await expect(wall).toHaveAttribute('data-cove-wall-renderer', '2d')
      await expect(window.locator('.workspace-pixel-wall__surface--2d')).toBeVisible()
      await expect.poll(() => readFallbackPixels(window)).toBeGreaterThan(100)
      expect(await animatedFramesAfter(window, 400)).toBe(0)
      await testInfo.attach('pixel-wall-lost', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })

      await window.evaluate(() => (window as LoseContextWindow).__wallLoseContext?.restoreContext())
      await expect(wall).toHaveAttribute('data-cove-wall-state', 'ready')
      await expect(wall).toHaveAttribute('data-cove-wall-renderer', 'webgl')
      await expect(window.locator('.workspace-pixel-wall__surface--2d')).toBeHidden()
      await expectAnimatedWall(window, testInfo)
    } finally {
      await electronApp.close()
    }
  })

  test('keeps cells between 13 and 26 screen pixels at every zoom', async ({ browserName }) => {
    void browserName
    const { electronApp, window } = await launchApp()
    try {
      await seed(window)
      await expectPaintedWall(window)
      const wall = window.getByTestId('workspace-pixel-wall')
      const cells = new Set<string>()
      for (const zoom of [0.3, 0.6, 1.4]) {
        await wheelToZoom(window, zoom)
        const actual = (await readCanvasViewport(window)).zoom
        await expect
          .poll(async () => Number(await wall.getAttribute('data-cove-wall-cell')))
          .toBeCloseTo(24 * 2 ** Math.ceil(Math.log2(13 / (24 * actual))) * actual, 1)
        const cell = Number(await wall.getAttribute('data-cove-wall-cell'))
        expect(cell).toBeGreaterThanOrEqual(13)
        expect(cell).toBeLessThan(26)
        cells.add(cell.toFixed(1))
      }
      expect(cells.size).toBeGreaterThan(1)
    } finally {
      await electronApp.close()
    }
  })
})

test.describe('Workspace Canvas - Background style', () => {
  test('switches between the pixel wall, the quiet dot grid and off, and holds still without twinkle', async ({
    browserName,
  }, testInfo) => {
    void browserName
    const { electronApp, window } = await launchApp()
    try {
      await seed(window)
      await expectPaintedWall(window)
      await changePixelAppearance(window, () =>
        setPixelEffect(window, 'canvasBackgroundTwinkleEnabled', false),
      )
      await expectStillWall(window)

      await changePixelAppearance(window, async () => {
        await setBackgroundStyle(window, 'minimal')
        // Twinkle belongs to the wall alone.
        await expect(window.getByTestId('settings-canvas-background-twinkle')).toBeDisabled()
      })
      await expect(window.getByTestId('workspace-pixel-wall')).toHaveCount(0)
      await expect(window.locator('.react-flow__background')).toBeVisible()
      // The quiet grid keeps the effects layer for event signals.
      await expect(window.getByTestId('workspace-pixel-layer')).toHaveCount(1)
      await testInfo.attach('background-minimal', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })

      await changePixelAppearance(window, () => setBackgroundStyle(window, 'off'))
      await expect(window.getByTestId('workspace-pixel-wall')).toHaveCount(0)
      await expect(window.locator('.react-flow__background')).toBeVisible()
      await expect
        .poll(() =>
          window.evaluate(async () => {
            const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
            const settings = raw ? JSON.parse(raw).settings : null
            return [settings?.canvasBackgroundStyle, settings?.canvasBackgroundTwinkleEnabled]
          }),
        )
        .toEqual(['off', false])

      await window.reload({ waitUntil: 'domcontentloaded' })
      await expect(window.locator('.react-flow__background')).toBeVisible()
      await expect(window.getByTestId('workspace-pixel-wall')).toHaveCount(0)
    } finally {
      await electronApp.close()
    }
  })
})

test.describe('Workspace Canvas - Work light', () => {
  test('leaves a resting window dark and lights a terminal for a moment when it prints', async ({
    browserName,
  }) => {
    void browserName
    const { electronApp, window } = await launchApp()
    try {
      await window.emulateMedia({ reducedMotion: 'no-preference' })
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'light-note',
            title: 'Resting note',
            kind: 'note',
            position: { x: 200, y: 160 },
            width: 320,
            height: 220,
            task: { text: 'Nothing happens here.' },
          },
          {
            id: 'light-terminal',
            title: 'Light terminal',
            position: { x: 560, y: 160 },
            width: 520,
            height: 320,
          },
        ],
        { settings: { uiTheme: 'dark', ...PIXEL_EFFECTS_ENABLED, language: 'en' } },
      )
      await expectPaintedWall(window)
      const lights = () =>
        window.evaluate(() =>
          (window.__opencovePixelWallTestApi?.getLights() ?? []).map(rect => rect.light ?? null),
        )
      const terminal = window.locator('.react-flow__node[data-id="light-terminal"]')
      await expect(terminal.locator('.terminal-node__transcript')).toContainText(/[>%$#]\s*$/)
      // Both windows are frosted glass on the wall, and neither lights it.
      expect(await window.evaluate(() => window.__opencovePixelWallTestApi?.getGlassCount())).toBe(
        2,
      )
      await window.waitForTimeout(3_300)
      await expect.poll(lights).toEqual([null, null])

      const working = await window.getByTestId('workspace-pixel-wall').evaluate(element => {
        // Any CSS colour, as the wall reads it.
        const probe = element.ownerDocument.createElement('i')
        probe.style.color = 'var(--cove-wall-light-working)'
        element.append(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color.match(/\d+/g)!.slice(0, 3).map(Number)
      })
      // The light fades within two seconds; remember it as frames go by.
      await window.evaluate(() => {
        const target = window as Window & { __coveSeenLight?: readonly number[] }
        const watch = () => {
          const light = window.__opencovePixelWallTestApi?.getLights()[1]?.light
          target.__coveSeenLight ??= light?.color
          requestAnimationFrame(watch)
        }
        requestAnimationFrame(watch)
      })
      await terminal.locator('.xterm').click()
      await window.keyboard.type('echo light')
      await window.keyboard.press('Enter')
      await expect
        .poll(() =>
          window.evaluate(
            () => (window as Window & { __coveSeenLight?: readonly number[] }).__coveSeenLight,
          ),
        )
        .toEqual(working)
      await expect.poll(lights).toEqual([null, null])
    } finally {
      await electronApp.close()
    }
  })
})

test.describe('Workspace Canvas - Wall first frame', () => {
  test('starts from the resting dots the first frame paints', async ({ browserName }, testInfo) => {
    void browserName
    const { electronApp, window } = await launchApp()
    try {
      await seed(window)
      const wall = window.getByTestId('workspace-pixel-wall')
      await expect(wall).toBeVisible()
      // The host itself carries the dots, so even a paint before any WebGL frame shows them.
      const base = await wall.evaluate(element => {
        const style = getComputedStyle(element)
        return {
          image: style.backgroundImage,
          size: style.backgroundSize,
          color: style.backgroundColor,
        }
      })
      expect(base.image).toContain('conic-gradient')
      expect(base.color).not.toBe('rgba(0, 0, 0, 0)')
      await expectPaintedWall(window)
      // 24 world units, as far apart as they are at this zoom.
      const { zoom } = await readCanvasViewport(window)
      const spacing = Number.parseFloat(base.size)
      expect(Math.log2(spacing / (24 * zoom)) % 1).toBeCloseTo(0, 1)
      await testInfo.attach('wall-first-frame', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    } finally {
      await electronApp.close()
    }
  })

  test('rests on one still frame while OpenCove is not the focused window and resumes on focus', async () => {
    const testInfo = test.info()
    const { electronApp, window } = await launchApp()
    try {
      await seed(window)
      await expectPaintedWall(window)
      await expectAnimatedWall(window, testInfo)
      // E2E windows never have focus, so the wall ignores it until a spec asks for the real thing.
      await useRealWallFocus(window)
      await broadcastMainFocus(electronApp, true)
      await expectAnimatedWall(window, testInfo)

      for (const leave of [
        () => broadcastMainFocus(electronApp, false),
        () => emitMainMinimize(electronApp),
      ]) {
        await leave()
        expect(await framesAfterSettling(window, 2000), 'frames painted while away').toBe(0)
        await testInfo.attach('pixel-wall-away', {
          body: await window.screenshot(),
          contentType: 'image/png',
        })

        await broadcastMainFocus(electronApp, true)
        await expectAnimatedWall(window, testInfo)
      }
    } finally {
      await electronApp.close()
    }
  })

  test('keeps animating while the window is focused and a Website node holds the keyboard focus', async () => {
    const testInfo = test.info()
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end('<!doctype html><html><body>website</body></html>')
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    server.unref()
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to resolve website test server address')
    }

    const { electronApp, window } = await launchApp({ windowMode: 'inactive' })
    try {
      await window.emulateMedia({ reducedMotion: 'no-preference' })
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'wall-website',
            title: 'wall-website',
            position: { x: 260, y: 160 },
            width: 640,
            height: 420,
            kind: 'website',
            task: {
              url: `http://127.0.0.1:${address.port}`,
              pinned: false,
              sessionMode: 'shared',
              profileId: null,
            },
          },
        ],
        {
          settings: {
            uiTheme: 'dark',
            ...PIXEL_EFFECTS_ENABLED,
            language: 'en',
            websiteWindowPolicy: { enabled: true },
          },
        },
      )
      await expectPaintedWall(window)
      await enableWebsiteWindowPolicy(window)
      await window
        .locator('.website-node')
        .first()
        .click({ position: { x: 200, y: 120 }, noWaitAfter: true })
      await expect
        .poll(async () => (await readWebsiteRuntimeState(electronApp, 'wall-website'))?.lifecycle)
        .toBe('active')

      await useRealWallFocus(window)
      await broadcastMainFocus(electronApp, true)
      // Playwright makes every page believe it has focus; the page must report its real one.
      const session = await window.context().newCDPSession(window)
      await session.send('Emulation.setFocusEmulationEnabled', { enabled: false })
      // The window is the focused one; the website view, not the app's page, holds the keyboard.
      await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.show()
        win?.focus()
        win?.webContents.focus()
      })
      await window.waitForTimeout(500)
      await electronApp.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]
        win?.__opencoveWebsiteWindowManager?.runtimeByNodeId
          .get('wall-website')
          ?.view?.webContents.focus()
      })
      // The premise: the page itself lost document focus to the website view.
      await expect.poll(() => window.evaluate(() => document.hasFocus())).toBe(false)
      await expectAnimatedWall(window, testInfo)
      expect(await framesAfter(window, 1000)).toBeGreaterThan(5)
    } finally {
      await electronApp.close()
      await closeWebsiteTestServer(server)
    }
  })
})
