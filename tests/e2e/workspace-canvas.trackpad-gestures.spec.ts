import { expect, test } from '@playwright/test'
import {
  buildEchoSequenceCommand,
  clearAndSeedWorkspace,
  dragMouse,
  launchApp,
  readCanvasViewport,
  readLocatorClientRect,
} from './workspace-canvas.helpers'
import {
  dispatchCanvasWheel,
  readResolvedCanvasInputMode,
  recordWheelGestures,
} from './workspace-canvas.trackpad-gestures.helpers'

test.describe('Workspace Canvas - Trackpad Gestures', () => {
  test('auto mode switches to trackpad interaction after gesture-like wheel input', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'auto-trackpad-select-node',
          title: 'terminal-auto-trackpad-select',
          position: { x: 220, y: 180 },
          width: 460,
          height: 300,
        },
      ])

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      await expect(pane).toBeVisible()
      await expect(window.locator('.react-flow__node.selected')).toHaveCount(0)

      await window.evaluate(() => {
        const paneElement = document.querySelector('.workspace-canvas .react-flow__pane')
        if (!(paneElement instanceof HTMLElement)) {
          return
        }

        const dispatch = (deltaX: number, deltaY: number, ctrlKey: boolean): void => {
          paneElement.dispatchEvent(
            new WheelEvent('wheel', {
              deltaX,
              deltaY,
              deltaMode: 0,
              ctrlKey,
              bubbles: true,
              cancelable: true,
            }),
          )
        }

        dispatch(0, 2, true)
        dispatch(1.1, 1.8, false)
        dispatch(1, 1.5, false)
      })

      const paneBox = await pane.boundingBox()
      if (!paneBox) {
        throw new Error('workspace pane bounding box unavailable')
      }

      await dragMouse(window, {
        start: { x: paneBox.x + 80, y: paneBox.y + 80 },
        end: { x: paneBox.x + 760, y: paneBox.y + 560 },
      })

      await expect(window.locator('.react-flow__node.selected')).toHaveCount(1)
    } finally {
      await electronApp.close()
    }
  })

  test('auto mode pans canvas on gesture-like scroll input', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'auto-trackpad-pan-node',
          title: 'terminal-auto-trackpad-pan',
          position: { x: 320, y: 220 },
          width: 460,
          height: 300,
        },
      ])

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      const canvas = window.locator('.workspace-canvas')
      await expect(pane).toBeVisible()
      await expect(canvas).toHaveAttribute('data-canvas-input-mode', 'mouse')

      // The node's frame in flow coordinates: a pan moves the camera, never the node.
      const panNode = window.locator('.react-flow__node[data-id="auto-trackpad-pan-node"]')
      const readNodeFrame = () =>
        panNode.evaluate(element => {
          const node = element as HTMLElement
          return {
            transform: node.style.transform,
            width: node.offsetWidth,
            height: node.offsetHeight,
          }
        })
      const nodeFrameBefore = await readNodeFrame()
      const before = await readCanvasViewport(window)

      // A pan of 30 gesture-like wheel events, one per animation frame, with real timers. React
      // Flow moves the camera per event; the camera is committed once, after it settles (S8,
      // #647), and a frame renders neither the shell nor WorkspaceCanvasInner.
      const panFrames = 30
      const pan = await window.evaluate(async frames => {
        const api = window.__opencoveWorkspaceCanvasTestApi!
        const paneElement = document.querySelector('.workspace-canvas .react-flow__pane')!
        // Startup commits are not the pan's: let the canvas go quiet for 500 ms, then count from
        // here. The terminal's startup can still land later (see the assertions below).
        const commitTotal = (): number =>
          Object.values(api.getCanvasCommitCounts?.() ?? {}).reduce((sum, n) => sum + n, 0)
        let quietSince = performance.now()
        let seen = commitTotal()
        const deadline = performance.now() + 8000
        while (performance.now() - quietSince < 500 && performance.now() < deadline) {
          await new Promise(resolve => setTimeout(resolve, 50))
          const now = commitTotal()
          if (now !== seen) {
            seen = now
            quietSince = performance.now()
          }
        }
        api.resetWindowCommitCounts()
        const sentAt: number[] = []
        for (let index = 0; index < frames; index += 1) {
          await new Promise<void>(resolve =>
            requestAnimationFrame(() => {
              sentAt.push(performance.now())
              paneElement.dispatchEvent(
                new WheelEvent('wheel', {
                  deltaX: 6.5,
                  deltaY: 9.25,
                  deltaMode: 0,
                  bubbles: true,
                  cancelable: true,
                }),
              )
              resolve()
            }),
          )
        }
        // The settle window (220 ms) and the commit's render.
        await new Promise(resolve => setTimeout(resolve, 400))
        // A gap of 200 ms or more between two events can let the camera settle (220 ms) mid-pan on a
        // slow runner; each such stall may add a settle commit and the capture flag's off and on.
        const stalls = sentAt.slice(1).filter((at, index) => at - sentAt[index]! >= 200).length
        return {
          stalls,
          commits: api.getCanvasCommitCounts?.() ?? {},
          records: api.getCanvasCommitRecords?.() ?? [],
        }
      }, panFrames)

      // eslint-disable-next-line no-console -- retain the commit records if this bound regresses.
      console.log('[trackpad pan commits]', JSON.stringify(pan))
      await test.info().attach('trackpad-pan-commits', {
        body: JSON.stringify(pan, null, 2),
        contentType: 'application/json',
      })
      await expect(canvas).toHaveAttribute('data-canvas-input-mode', 'trackpad')
      await expect
        .poll(async () => {
          const current = await readCanvasViewport(window)
          return Math.hypot(current.x - before.x, current.y - before.y)
        })
        .toBeGreaterThan(4)
      // Before S8 the pan committed once per event (30 commits list `viewport`). The camera is now
      // committed once per settle (once at the end, plus once per stall of the pan itself, a gap
      // that lets the camera be still for the settle window), and since PR 3 the canvas takes no
      // viewport prop, so a settle commit renders nobody and no commit lists `viewport`.
      const innerRecords = pan.records.filter(record => record.component === 'WorkspaceCanvasInner')
      const hostRecords = pan.records.filter(record => record.component === 'CanvasFlowHost')
      expect(innerRecords.filter(record => record.changed.includes('viewport'))).toEqual([])
      // Count only what the pan causes, by what each commit changed. Two parts of the terminal's
      // startup land after launch at times the quiet wait above cannot bound, and on macOS both can
      // land during the pan (#781, #933):
      // - its display calibration, which renders Inner (the calibration inputs) and so the host
      //   (`props`);
      // - its first measured geometry, a document write about a second after launch, with or
      //   without a calibration, which renders the host (`documentNodes`).
      // A commit that changed only those is not the pan's.
      const calibrationInputs = new Set(['terminalDisplayCalibration', 'terminalDisplayMetrics'])
      const panInnerCommits = innerRecords.filter(
        record =>
          record.changed.length === 0 ||
          record.changed.some(input => !calibrationInputs.has(input)),
      )
      // The detected mode and the capture flag live in the canvas store's `ui` slice (#821 item 4),
      // and the view subscribes to them: a gesture renders the view, never Inner or the host. Before
      // that the mode switch and the capture flag rendered both (measured: 2 each, and per stall the
      // flag's off and on).
      expect(panInnerCommits).toEqual([])
      // The host renders when Inner does (`props`: Inner's commits are checked above) and when a
      // store value it reads changes. A pan changes none of them: no live node, frame preview,
      // selection or Space.
      const startupHostInputs = new Set(['props', 'documentNodes'])
      const panHostCommits = hostRecords.filter(
        record =>
          record.changed.length === 0 ||
          record.changed.some(input => !startupHostInputs.has(input)),
      )
      expect(panHostCommits).toEqual([])
      // A document write is not counted above, so check that the pan wrote no node frame.
      expect(await readNodeFrame()).toEqual(nodeFrameBefore)
    } finally {
      await electronApp.close()
    }
  })

  test('locks trackpad pan target to canvas across contiguous wheel gestures', async ({
    browserName: _browserName,
  }, testInfo) => {
    const { electronApp, window } = await launchApp()

    let wheelEvents: Awaited<ReturnType<typeof recordWheelGestures>> | undefined
    try {
      // Install before seeding reloads the renderer and captures its timer APIs.
      await window.clock.install()
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'trackpad-pan-lock-node',
            title: 'terminal-trackpad-pan-lock',
            position: { x: 320, y: 260 },
            width: 460,
            height: 300,
          },
        ],
        {
          settings: {
            canvasInputMode: 'trackpad',
          },
        },
      )

      await window.clock.pauseAt(await window.evaluate(() => Date.now() + 1000))
      wheelEvents = await recordWheelGestures(window)
      const pane = window.locator('.workspace-canvas .react-flow__pane')
      const canvas = window.locator('.workspace-canvas')
      const terminal = window.locator('.terminal-node').first()
      const terminalSurface = terminal.locator('.terminal-node__terminal')
      await expect(pane).toBeVisible()
      await expect(terminal).toBeVisible()
      await expect(terminalSurface).toBeVisible()
      const paneBox = await readLocatorClientRect(pane)
      const terminalSurfaceBox = await readLocatorClientRect(terminalSurface)

      const before = await readCanvasViewport(window)

      await window.mouse.move(paneBox.x + 120, paneBox.y + 120)
      await window.mouse.wheel(120, 0)
      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'true')
      // Keep pointer movement and the next wheel inside the 220 ms active window,
      // even when Playwright round trips take longer on an inactive, loaded runner.
      await window.clock.runFor(16)

      await window.mouse.move(
        terminalSurfaceBox.x + terminalSurfaceBox.width * 0.5,
        terminalSurfaceBox.y + terminalSurfaceBox.height * 0.5,
      )
      await window.mouse.wheel(120, 0)

      await expect
        .poll(async () => {
          const current = await readCanvasViewport(window)
          return Math.abs(current.x - before.x)
        })
        .toBeGreaterThan(80)
      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'true')
      const events = await wheelEvents.jsonValue()
      expect(events).toHaveLength(2)
      expect(events.map(event => event.deltaX)).toEqual([120, 120])
      expect(events[1].timeStamp - events[0].timeStamp).toBe(16)
      expect(events[1].captureActive).toBe('true')
    } finally {
      try {
        if (wheelEvents) {
          await testInfo.attach('wheel-gesture-events', {
            body: JSON.stringify(await wheelEvents.jsonValue()),
            contentType: 'application/json',
          })
        }
      } finally {
        await electronApp.close()
      }
    }
  })

  test('keeps canvas wheel ownership after a gesture gap until pointer intent changes', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'trackpad-canvas-owner-persists-node-hover',
            title: 'terminal-trackpad-canvas-owner-persists',
            position: { x: 320, y: 240 },
            width: 520,
            height: 320,
          },
        ],
        {
          settings: {
            canvasInputMode: 'trackpad',
          },
        },
      )

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      const canvas = window.locator('.workspace-canvas')
      const terminal = window.locator('.terminal-node').first()
      const terminalSurface = terminal.locator('.terminal-node__terminal')
      const xterm = terminal.locator('.xterm')
      await expect(pane).toBeVisible()
      await expect(terminalSurface).toBeVisible()
      await expect(xterm).toBeVisible()

      await xterm.click()
      const terminalInput = terminal.locator('.xterm-helper-textarea')
      await expect(terminalInput).toBeFocused()
      await window.keyboard.type(buildEchoSequenceCommand('TRACKPAD_OWNER_IDLE', 260))
      await window.keyboard.press('Enter')
      await expect(terminal).toContainText('TRACKPAD_OWNER_IDLE_260')

      const paneBox = await readLocatorClientRect(pane)
      const terminalSurfaceBox = await readLocatorClientRect(terminalSurface)

      await window.mouse.move(paneBox.x + 96, paneBox.y + 96)
      await window.mouse.wheel(36, 0)
      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'true')

      const hoverPoint = {
        x: terminalSurfaceBox.x + terminalSurfaceBox.width * 0.5,
        y: terminalSurfaceBox.y + terminalSurfaceBox.height * 0.5,
      }
      await window.mouse.move(hoverPoint.x, hoverPoint.y)
      await window.mouse.wheel(18, 0)

      await expect
        .poll(async () => {
          return await window.evaluate(
            ({ x, y }) =>
              document.elementFromPoint(x, y)?.closest('.terminal-node__terminal') !== null,
            hoverPoint,
          )
        })
        .toBe(true)

      await window.waitForTimeout(280)
      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'false')

      const beforeViewport = await readCanvasViewport(window)
      const beforeTerminalViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'trackpad-canvas-owner-persists-node-hover')

      await window.mouse.wheel(18, 0)

      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'true')
      await expect
        .poll(async () => {
          const current = await readCanvasViewport(window)
          return Math.abs(current.x - beforeViewport.x)
        })
        .toBeGreaterThan(8)

      const afterTerminalViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'trackpad-canvas-owner-persists-node-hover')
      expect(beforeTerminalViewportY).not.toBeNull()
      expect(afterTerminalViewportY).toBe(beforeTerminalViewportY)
    } finally {
      await electronApp.close()
    }
  })

  test('restores terminal wheel scrolling after a trackpad pan gesture gap', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'trackpad-terminal-scroll-after-pan',
            title: 'terminal-trackpad-scroll-after-pan',
            position: { x: 240, y: 200 },
            width: 520,
            height: 320,
          },
        ],
        {
          settings: {
            canvasInputMode: 'trackpad',
          },
        },
      )

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      const canvas = window.locator('.workspace-canvas')
      const terminal = window.locator('.terminal-node').first()
      await expect(pane).toBeVisible()
      await expect(terminal).toBeVisible()

      const xterm = terminal.locator('.xterm')
      await expect(xterm).toBeVisible()
      await xterm.click()
      const terminalInput = terminal.locator('.xterm-helper-textarea')
      await expect(terminalInput).toBeFocused()
      await window.keyboard.type(buildEchoSequenceCommand('TRACKPAD_SCROLL', 260))
      await window.keyboard.press('Enter')
      await expect(terminal).toContainText('TRACKPAD_SCROLL_260')

      await window.evaluate(() => {
        const paneElement = document.querySelector('.workspace-canvas .react-flow__pane')
        if (!(paneElement instanceof HTMLElement)) {
          return
        }

        paneElement.dispatchEvent(
          new WheelEvent('wheel', {
            deltaX: 160,
            deltaY: 24,
            deltaMode: 0,
            bubbles: true,
            cancelable: true,
          }),
        )
      })

      await window.waitForTimeout(280)
      await expect(canvas).toHaveAttribute('data-cove-wheel-gesture-capture-active', 'false')
      const beforeViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'trackpad-terminal-scroll-after-pan')

      await terminal.hover()
      await window.mouse.wheel(0, -900)
      await window.waitForTimeout(120)

      const afterViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'trackpad-terminal-scroll-after-pan')
      expect(beforeViewportY).not.toBeNull()
      expect(afterViewportY).not.toBeNull()
      expect(afterViewportY).toBeLessThan(beforeViewportY as number)
    } finally {
      await electronApp.close()
    }
  })

  test('auto mode keeps trackpad canvas behavior while mouse wheel scrolls terminal', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(window, [
        {
          id: 'auto-terminal-wheel-scroll-node',
          title: 'terminal-auto-terminal-wheel-scroll',
          position: { x: 240, y: 200 },
          width: 520,
          height: 320,
        },
      ])

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      const canvas = window.locator('.workspace-canvas')
      const terminal = window.locator('.terminal-node').first()
      await expect(pane).toBeVisible()
      await expect(terminal).toBeVisible()

      await dispatchCanvasWheel(window, {
        deltaX: 0,
        deltaY: 2,
        deltaMode: 0,
        ctrlKey: true,
      })

      await expect(canvas).toHaveAttribute('data-canvas-input-mode', 'trackpad')

      const xterm = terminal.locator('.xterm')
      await expect(xterm).toBeVisible()
      await xterm.click()
      const terminalInput = terminal.locator('.xterm-helper-textarea')
      await expect(terminalInput).toBeFocused()
      await window.keyboard.type(buildEchoSequenceCommand('AUTO_WHEEL_SCROLL', 260))
      await window.keyboard.press('Enter')
      await expect(terminal).toContainText('AUTO_WHEEL_SCROLL_260')
      const beforeViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'auto-terminal-wheel-scroll-node')

      await terminal.hover()
      await window.mouse.wheel(0, -900)
      await window.waitForTimeout(120)

      const afterViewportY = await window.evaluate(nodeId => {
        return window.__opencoveTerminalSelectionTestApi?.getViewportY(nodeId) ?? null
      }, 'auto-terminal-wheel-scroll-node')
      expect(beforeViewportY).not.toBeNull()
      expect(afterViewportY).not.toBeNull()
      expect(afterViewportY).toBeLessThan(beforeViewportY as number)
      await expect(canvas).toHaveAttribute('data-canvas-input-mode', 'trackpad')
      expect(await readResolvedCanvasInputMode(window)).toBe('trackpad')
    } finally {
      await electronApp.close()
    }
  })

  test('uses pointer location as zoom anchor for trackpad pinch', async () => {
    const { electronApp, window } = await launchApp()

    try {
      await clearAndSeedWorkspace(
        window,
        [
          {
            id: 'trackpad-pinch-anchor-node',
            title: 'terminal-trackpad-pinch-anchor',
            position: { x: 420, y: 300 },
            width: 520,
            height: 320,
          },
        ],
        {
          settings: {
            canvasInputMode: 'trackpad',
          },
        },
      )

      const pane = window.locator('.workspace-canvas .react-flow__pane')
      await expect(pane).toBeVisible()

      const initialViewport = await readCanvasViewport(window)

      const invariants = await window.evaluate(initial => {
        const paneElement = document.querySelector('.workspace-canvas .react-flow__pane')
        if (!(paneElement instanceof HTMLElement)) {
          return null
        }

        const rect = paneElement.getBoundingClientRect()
        const anchorClientX = rect.left + rect.width * 0.82
        const anchorClientY = rect.top + rect.height * 0.26
        const anchorLocalX = anchorClientX - rect.left
        const anchorLocalY = anchorClientY - rect.top

        const flowBefore = {
          x: (anchorLocalX - initial.x) / initial.zoom,
          y: (anchorLocalY - initial.y) / initial.zoom,
        }

        paneElement.dispatchEvent(
          new WheelEvent('wheel', {
            deltaX: 0,
            deltaY: -120,
            deltaMode: 0,
            ctrlKey: true,
            clientX: anchorClientX,
            clientY: anchorClientY,
            bubbles: true,
            cancelable: true,
          }),
        )

        return {
          anchorLocalX,
          anchorLocalY,
          flowBefore,
        }
      }, initialViewport)

      if (!invariants) {
        throw new Error('workspace pane element unavailable for pinch anchor test')
      }

      const nextViewport = await readCanvasViewport(window)
      expect(nextViewport.zoom).toBeGreaterThan(initialViewport.zoom)

      const flowAfter = {
        x: (invariants.anchorLocalX - nextViewport.x) / nextViewport.zoom,
        y: (invariants.anchorLocalY - nextViewport.y) / nextViewport.zoom,
      }

      expect(Math.abs(flowAfter.x - invariants.flowBefore.x)).toBeLessThan(0.6)
      expect(Math.abs(flowAfter.y - invariants.flowBefore.y)).toBeLessThan(0.6)

      // A swipe moves the windows as far as the fingers ask, above and below 100% zoom (#988).
      const terminal = window.locator('.terminal-node').first()
      const swipe = async (): Promise<{ x: number; y: number; zoom: number }> => {
        const before = await readLocatorClientRect(terminal)
        await dispatchCanvasWheel(window, { deltaX: 120, deltaY: 60 })
        const after = await readLocatorClientRect(terminal)
        const { zoom } = await readCanvasViewport(window)
        return { x: after.x - before.x, y: after.y - before.y, zoom }
      }

      const zoomedIn = await swipe()
      expect(zoomedIn.zoom).toBeGreaterThan(1.1)
      await dispatchCanvasWheel(window, { deltaY: 500, ctrlKey: true })
      const zoomedOut = await swipe()
      expect(zoomedOut.zoom).toBeLessThan(0.7)

      for (const moved of [zoomedIn, zoomedOut]) {
        expect(Math.abs(moved.x + 120)).toBeLessThan(1)
        expect(Math.abs(moved.y + 60)).toBeLessThan(1)
      }
    } finally {
      await electronApp.close()
    }
  })
})
