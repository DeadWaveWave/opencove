import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'
import {
  DRAG_NODE,
  prepareDragScene,
  sampleContinuousDrag,
} from './workspace-canvas.drag-performance.helpers'

test('dragging commits only the moving window and persists its final geometry on release', async () => {
  const { electronApp, window } = await launchApp({ deviceScaleFactor: 2 })
  const readNode = () =>
    window.evaluate(async id => {
      const state = JSON.parse(
        (await window.opencoveApi.persistence.readWorkspaceStateRaw()) ?? '{}',
      )
      return state.workspaces?.[0]?.nodes?.find((node: { id: string }) => node.id === id)
    }, DRAG_NODE)
  try {
    await electronApp.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.setContentSize(1440, 900, false),
    )
    const session = await window.context().newCDPSession(window)
    await session.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'no-preference' },
        { name: 'prefers-reduced-transparency', value: 'no-preference' },
      ],
    })
    await prepareDragScene(window)
    const before = await readNode()
    const result = await sampleContinuousDrag(window, 120)
    // eslint-disable-next-line no-console -- retain per-window evidence if this invariant regresses.
    console.log('[drag commits]', JSON.stringify(result))
    await test.info().attach('drag-commits', {
      body: JSON.stringify(result, null, 2),
      contentType: 'application/json',
    })
    expect(result.persistedPositionDuringDrag).toEqual(before.position)
    const { [DRAG_NODE]: moving = 0, ...otherHeaders } = result.windowCommitsByNode!
    expect(moving).toBeGreaterThan(0)
    expect(otherHeaders).toEqual({})
    const { [DRAG_NODE]: movingShell = 0, ...otherShells } = result.presentationCommits!
    expect(movingShell).toBeGreaterThan(0)
    expect(otherShells).toEqual({})
    expect(result.minimapMutations).toBe(0)
    const position = await window
      .locator(`.react-flow__node[data-id="${DRAG_NODE}"]`)
      .evaluate(element => {
        const matrix = new DOMMatrixReadOnly((element as HTMLElement).style.transform)
        return { x: matrix.m41, y: matrix.m42 }
      })
    // Inline transforms round coordinates; persistence retains the full precision.
    await expect
      .poll(async () => (await readNode()).position)
      .toEqual({
        x: expect.closeTo(position.x, 3),
        y: expect.closeTo(position.y, 3),
      })
    const after = await readNode()
    expect(after).toEqual({ ...before, position: after.position })
    await expect
      .poll(() =>
        window.evaluate(
          point =>
            window
              .__opencovePixelWallTestApi!.getLights()
              .some(
                light =>
                  Math.abs(light.x - point.x) < 0.1 &&
                  Math.abs(light.y - point.y) < 0.1 &&
                  light.width === 360 &&
                  light.height === 240,
              ),
          position,
        ),
      )
      .toBe(true)
    // S6 (#738): a drag frame renders the flow host, not WorkspaceCanvasInner. The 120 frames, the
    // release and the writes around them may commit it twice at most; the attachment above holds
    // `canvasCommitCauses` (which inputs changed) if this ever grows.
    expect(result.canvasCommits?.WorkspaceCanvasInner ?? 0).toBeLessThanOrEqual(2)
    // #821 item 3: the shell holds no workspace document, so a drag renders neither App nor
    // anything it holds. The window above is the whole drag, its frames and the writes around it.
    expect(result.canvasCommits?.App ?? 0).toBe(0)
    await test
      .info()
      .attach('settled-drag-windows', { body: await window.screenshot(), contentType: 'image/png' })
  } finally {
    await electronApp.close()
  }
})

test('the app shell commits nothing at idle: the performance samplers do not render App', async () => {
  const { electronApp, window } = await launchApp()

  try {
    await clearAndSeedWorkspace(window, [
      {
        id: 'idle-commits-node',
        title: 'terminal-idle-commits',
        position: { x: 220, y: 180 },
        width: 460,
        height: 300,
      },
    ])
    await expect(window.locator('.workspace-canvas .react-flow__pane')).toBeVisible()

    const idle = await window.evaluate(async () => {
      const api = window.__opencoveWorkspaceCanvasTestApi!
      // A fresh profile calibrates its terminal across animation frames. At CI's slower cadence
      // it can be quiet for 500 ms while still measuring, then legitimately commit its result.
      // Require that startup work to finish as well as every probed component going quiet.
      const readCalibration = (): string | null =>
        localStorage.getItem('opencove:terminal-display-calibration:v1')
      // Positive control: `App` committed while the app started, so the probe is wired. Without it
      // an absent probe also reads 0 below.
      const startupAppCommits = api.getCanvasCommitCounts?.().App ?? 0
      const commitTotal = (): number =>
        Object.values(api.getCanvasCommitCounts?.() ?? {}).reduce((sum, n) => sum + n, 0)
      let quietSince = performance.now()
      let seen = commitTotal()
      let calibration = readCalibration()
      const deadline = performance.now() + 8000
      while (
        (!calibration || performance.now() - quietSince < 500) &&
        performance.now() < deadline
      ) {
        await new Promise(resolve => setTimeout(resolve, 50))
        const now = commitTotal()
        const nextCalibration = readCalibration()
        if (now !== seen || nextCalibration !== calibration) {
          seen = now
          calibration = nextCalibration
          quietSince = performance.now()
        }
      }
      const startup = {
        calibration: JSON.parse(calibration ?? 'null'),
        quietMs: performance.now() - quietSince,
      }
      api.resetWindowCommitCounts()
      // Three seconds is three DOM, trend and frame samples of the shell's samplers (1 Hz each).
      await new Promise(resolve => setTimeout(resolve, 3000))
      return {
        startupAppCommits,
        startup,
        counts: api.getCanvasCommitCounts?.() ?? {},
        records: api.getCanvasCommitRecords?.() ?? [],
        environment: { focused: document.hasFocus(), visibility: document.visibilityState },
      }
    })

    // eslint-disable-next-line no-console -- retain the counts if this bound regresses.
    console.log('[idle commits]', JSON.stringify(idle))
    await test.info().attach('idle-commits', {
      body: JSON.stringify(idle, null, 2),
      contentType: 'application/json',
    })
    // Before the samplers moved out of App it committed about three times a second (about 9 here).
    expect(idle.startupAppCommits).toBeGreaterThan(0)
    expect(idle.startup.calibration).not.toBeNull()
    expect(idle.startup.quietMs).toBeGreaterThanOrEqual(500)
    expect(idle.counts.App ?? 0).toBe(0)
  } finally {
    await electronApp.close()
  }
})
