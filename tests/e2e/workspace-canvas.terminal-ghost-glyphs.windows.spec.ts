import { expect, test, type Page } from '@playwright/test'
import { replayScreen } from '../../src/app/cli/core/screenReplay'
import { buildNodeEvalCommand, clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'

const ids = ['probe-a', 'probe-b'] as const
const count = 64
const expectedRow = (id: string, index: number): string => `OC765_${id}_${index}_OK`

function program(id: string): string {
  return [
    'let i=0;',
    'const tick=setInterval(()=>{',
    "process.stdout.write('\\r\\x1b[2K\\x1b[31mSTALE_ABCDEFGHIJKLMNOPQRSTUVWXYZ\\x1b[0m');",
    'const row=' + JSON.stringify(`OC765_${id}_`) + "+i+'_OK';",
    "setTimeout(()=>process.stdout.write('\\r\\x1b[2K'+row+'\\n'),12);",
    `if(++i===${count}) clearInterval(tick);`,
    '},35);',
  ].join('')
}

async function readPhase(page: Page, id: string, marker: string) {
  const result = await page.evaluate(
    async ({ id, marker }) => {
      const probe = window.__opencoveTerminalSelectionTestApi
      const sessionId = probe?.getRuntimeSessionId(id)
      if (!probe || !sessionId) throw new Error('Terminal has no runtime session')
      await probe.flushOutput(id)
      return {
        worker: await window.opencoveApi.pty.presentationSnapshot({ sessionId }),
        buffer: probe.getBufferText(id, marker),
        viewportY: probe.getViewportY(id),
        geometry: probe.getSize(id),
        rendererKind: probe.getRenderMetrics(id)?.rendererStructuralKind,
      }
    },
    { id, marker },
  )
  const rows = replayScreen(result.worker, 300)
  return {
    renderer: result.buffer,
    viewportY: result.viewportY,
    geometry: result.geometry,
    rendererKind: result.rendererKind,
    worker: {
      cols: result.worker.cols,
      rows: result.worker.rows,
      bufferKind: result.worker.bufferKind,
      appliedSeq: result.worker.appliedSeq,
      text: rows.filter(row => row.includes(`OC765_${id}_`)),
    },
  }
}

test('diagnose stale glyphs during concurrent terminal redraw, resize and scrollback (#765)', async () => {
  test.skip(process.platform !== 'win32', 'Windows ConPTY diagnostics')
  test.setTimeout(75_000)
  const { electronApp, window } = await launchApp({ deviceScaleFactor: 1.5 })
  try {
    await clearAndSeedWorkspace(
      window,
      ids.map((id, index) => ({
        id,
        title: id,
        position: { x: 100 + index * 500, y: 90 },
        width: 420,
        height: 350,
      })),
      { settings: { nodeCreationPixelEffectEnabled: false, nodeClosePixelEffectEnabled: false } },
    )

    const sessionIds = await Promise.all(
      ids.map(async id => {
        const resolve = () =>
          window.evaluate(
            id => window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(id) ?? null,
            id,
          )
        await expect.poll(resolve).toBeTruthy()
        const sessionId = await resolve()
        if (!sessionId) throw new Error(`Runtime session lost: ${id}`)
        return sessionId
      }),
    )
    await Promise.all(
      ids.map((id, index) =>
        window.evaluate(
          ({ sessionId, data }) => window.opencoveApi.pty.write({ sessionId, data }),
          { sessionId: sessionIds[index]!, data: `${buildNodeEvalCommand(program(id))}\r` },
        ),
      ),
    )
    for (const id of ids) {
      await expect
        .poll(() =>
          window.evaluate(
            ({ id, marker }) =>
              window.__opencoveTerminalSelectionTestApi?.getBufferText(id, marker)
                ?.markerAbsoluteLine ?? null,
            { id, marker: expectedRow(id, count - 1) },
          ),
        )
        .not.toBeNull()
    }

    const id = ids[0]
    const node = window.locator(`[data-id="${id}"] .terminal-node`)
    const screen = node.locator('.xterm-screen')
    const oldRow = expectedRow(id, 12)
    const latestRow = expectedRow(id, count - 1)
    const capture = async (label: string, marker: string) => {
      await window.evaluate(
        () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const sample = await readPhase(window, id, marker)
      await test.info().attach(`${label}-state`, {
        body: JSON.stringify(sample, null, 2),
        contentType: 'application/json',
      })
      await test.info().attach(`${label}-screen`, {
        body: await screen.screenshot(),
        contentType: 'image/png',
      })
      console.log(
        `#765 ${label}: worker=${sample.worker.text.map(x => x.trimEnd()).includes(marker)} renderer=${sample.renderer?.viewportLines?.includes(marker)} mode=${sample.rendererKind ?? 'unknown'}`,
      )
      expect
        .soft(
          sample.worker.text.map(x => x.trimEnd()),
          `${label}: Worker has clean row`,
        )
        .toContain(marker)
      expect
        .soft(sample.renderer?.viewportLines ?? [], `${label}: desktop has clean row`)
        .toContain(marker)
    }
    const scrollTo = async (marker: string) => {
      expect(
        await window.evaluate(
          ({ id, marker }) => {
            const probe = window.__opencoveTerminalSelectionTestApi
            const row = probe?.getBufferText(id, marker)?.markerAbsoluteLine
            return row == null ? false : probe?.scrollToLine(id, Math.max(0, row - 2))
          },
          { id, marker },
        ),
      ).toBe(true)
      // Check position without requiring the row to be clean; that is the signal under test.
      await expect
        .poll(() =>
          window.evaluate(
            id => window.__opencoveTerminalSelectionTestApi?.getViewportY(id) ?? Infinity,
            id,
          ),
        )
        .toBeLessThan(30)
    }
    await capture('01-live', latestRow)
    await scrollTo(oldRow)
    await capture('02-scrollback-before-resize', oldRow)
    await window.evaluate(id => window.__opencoveTerminalSelectionTestApi?.scrollToBottom(id), id)
    const before = await window.evaluate(
      id => window.__opencoveTerminalSelectionTestApi?.getSize(id),
      id,
    )
    const right = await node.getByTestId('terminal-resizer-right').boundingBox()
    if (!right) throw new Error('Terminal right resize handle not visible')
    const x = right.x + right.width / 2
    const y = right.y + right.height / 2
    await window.mouse.move(x, y)
    await window.mouse.down()
    await window.mouse.move(x + 70, y, { steps: 8 })
    await window.mouse.up()
    await expect
      .poll(() =>
        window.evaluate(id => window.__opencoveTerminalSelectionTestApi?.getSize(id)?.cols, id),
      )
      .toBeGreaterThan(before?.cols ?? 0)
    await capture('03-after-resize', latestRow)
    await scrollTo(oldRow)
    await capture('04-scrollback-after-resize', oldRow)
  } finally {
    await electronApp.close()
  }
})
