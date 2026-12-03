import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, readLocatorClientRect } from './workspace-canvas.helpers'
import {
  readTerminalFitBox,
  recoveredTerminalHasFreshOutput,
} from './terminal-binding-recovery.helpers'

for (const uiTheme of ['dark', 'light'] as const) {
  test(`Windows recovered terminals publish their binding and accept fresh input (${uiTheme})`, async () => {
    test.skip(process.platform !== 'win32', 'Windows terminal recovery')
    const { electronApp, window } = await launchApp({
      deviceScaleFactor: 1.5,
      env: { OPENCOVE_WORKER_CLIENT: '1' },
    })
    const nodeId = 'binding-recovery'
    const terminal = window.locator(`[data-id="${nodeId}"] .terminal-node`)
    const runtimeId = () =>
      window.evaluate(
        id => window.__opencoveTerminalSelectionTestApi?.getRuntimeSessionId(id),
        nodeId,
      )
    try {
      await clearAndSeedWorkspace(
        window,
        [{ id: nodeId, title: nodeId, position: { x: 80, y: 80 }, width: 560, height: 380 }],
        { settings: { uiTheme, terminalDisplayAutoReferenceEnabled: false } },
      )
      await expect.poll(runtimeId).toBeTruthy()
      const oldSessionId = (await runtimeId())!
      // Kill only once the first fit is confirmed. A commit that fails before it keeps xterm's
      // default 80 x 24 grid, which overflows this window whatever the notice does.
      await expect
        .poll(() =>
          window.evaluate(
            async ({ id, sessionId }) => {
              const api = window.__opencoveTerminalSelectionTestApi
              const grid = api?.getSize(id)
              const proposed = api?.getProposedGeometry(id)
              const snapshot = await window.opencoveApi.pty.presentationSnapshot({ sessionId })
              return (
                !!grid &&
                grid.cols === proposed?.cols &&
                grid.rows === proposed?.rows &&
                grid.cols === snapshot.cols &&
                grid.rows === snapshot.rows
              )
            },
            { id: nodeId, sessionId: oldSessionId },
          ),
        )
        .toBe(true)
      const fitBoxBeforeNotice = await window.evaluate(readTerminalFitBox, { nodeId })
      expect(fitBoxBeforeNotice?.verticalOverflowPx).not.toBeNull()
      expect(
        fitBoxBeforeNotice!.verticalOverflowPx!,
        JSON.stringify(fitBoxBeforeNotice),
      ).toBeLessThanOrEqual(2)
      await window.evaluate(async sessionId => {
        await window.opencoveApi.pty.kill({ sessionId })
      }, oldSessionId)
      const containerSize = () =>
        terminal
          .locator('.terminal-node__terminal')
          .evaluate(element => ({ width: element.clientWidth, height: element.clientHeight }))
      // Let the kill settle first: a banner that shows after it is not the geometry notice.
      let heightBeforeNotice = -1
      await expect
        .poll(async () => {
          const first = (await containerSize()).height
          await window.waitForTimeout(100)
          heightBeforeNotice = (await containerSize()).height
          return first === heightBeforeNotice
        })
        .toBe(true)
      const resizer = await readLocatorClientRect(terminal.getByTestId('terminal-resizer-right'))
      await window.mouse.move(resizer.x + resizer.width / 2, resizer.y + resizer.height / 2)
      await window.mouse.down()
      await window.mouse.move(resizer.x + 90, resizer.y + resizer.height / 2, { steps: 8 })
      await window.mouse.up()
      const feedback = terminal.getByTestId('terminal-geometry-feedback')
      await expect(feedback).toBeVisible()
      const warningRect = await readLocatorClientRect(feedback)
      const bodyRect = await readLocatorClientRect(terminal.locator('.terminal-node__body'))
      // The notice floats over the top edge of the body and takes no layout space (#712).
      expect(warningRect.y).toBeGreaterThanOrEqual(bodyRect.y - 1)
      expect(warningRect.y + warningRect.height).toBeLessThanOrEqual(bodyRect.y + bodyRect.height)
      // The drag only changed the width, so the notice must not have changed the height.
      expect((await containerSize()).height).toBe(heightBeforeNotice)
      const fitBox = await window.evaluate(readTerminalFitBox, { nodeId })
      expect(fitBox?.verticalOverflowPx).not.toBeNull()
      expect(fitBox!.verticalOverflowPx!, JSON.stringify(fitBox)).toBeLessThanOrEqual(2)
      await test.info().attach('geometry-warning-over-content', {
        body: await terminal.screenshot(),
        contentType: 'image/png',
      })
      await expect
        .poll(() =>
          window.evaluate(async sessionId => {
            const result = await window.opencoveApi.controlSurface.invoke<{
              sessions: Array<{ sessionId: string; status: string }>
            }>({ kind: 'query', id: 'session.list', payload: {} })
            return result.sessions.find(session => session.sessionId === sessionId)?.status
          }, oldSessionId),
        )
        .toBe('exited')
      await window.reload({ waitUntil: 'domcontentloaded' })
      await expect.poll(runtimeId).toBeTruthy()
      await expect.poll(runtimeId).not.toBe(oldSessionId)
      const recoveredSessionId = (await runtimeId())!
      await expect
        .poll(() =>
          window.evaluate(async id => {
            const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
            const state = JSON.parse(raw!)
            return state.workspaces
              .flatMap(
                (workspace: { nodes: Array<{ id: string; sessionId: string }> }) => workspace.nodes,
              )
              .find((node: { id: string }) => node.id === id)?.sessionId
          }, nodeId),
        )
        .toBe(recoveredSessionId)
      await window.reload({ waitUntil: 'domcontentloaded' })
      await expect.poll(runtimeId).toBe(recoveredSessionId)
      await expect(terminal.locator('.xterm')).toBeVisible()
      const marker = `RECOVERED_${Date.now().toString(36)}`
      await terminal.locator('.xterm-helper-textarea').focus()
      await window.keyboard.type(`Write-Output ('${marker}' + '_INPUT_OK')`)
      await window.keyboard.press('Enter')
      await expect
        .poll(() =>
          window.evaluate(recoveredTerminalHasFreshOutput, {
            nodeId,
            sessionId: recoveredSessionId,
            marker,
          }),
        )
        .toBe(true)
      await expect(terminal.getByTestId('terminal-geometry-feedback')).toHaveCount(0)
      await test.info().attach('recovered-terminal-input', {
        body: await terminal.screenshot(),
        contentType: 'image/png',
      })
    } finally {
      await electronApp.close()
    }
  })
}
