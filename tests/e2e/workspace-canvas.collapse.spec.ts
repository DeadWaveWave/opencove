import { attachFailureFrame, isE2EDiagnosticsEnabled } from './diagnostics'
import { expect, test, type Page } from '@playwright/test'
import { buildNodeEvalCommand, launchApp, selectCoveOption } from './workspace-canvas.helpers'
import {
  createMaterialFixture,
  seedMaterialFixture,
  MATERIAL_NODE_KINDS,
  MATERIAL_TERMINAL,
} from './workspace-canvas.spatial-pixel.materials.fixture'
import { openPixelAppearance } from './workspace-canvas.pixel-effects.helpers'
import { getCollapsedNodeSize } from '../../src/contexts/workspace/domain/collapsedNodeGeometry'

const CARD = getCollapsedNodeSize()

async function identity(page: Page) {
  return page.evaluate(id => {
    const api = window.__opencoveTerminalSelectionTestApi
    const element = document.querySelector(
      `[data-id="${id}"] .terminal-node__terminal`,
    ) as HTMLElement
    return {
      sessionId: api?.getRuntimeSessionId(id),
      instanceId: api?.getRenderMetrics(id)?.instanceId,
      size: api?.getSize(id),
      body: { width: element.clientWidth, height: element.clientHeight },
    }
  }, MATERIAL_TERMINAL)
}

test('collapses all window kinds without remounting editors or resizing a live PTY, and restores Space layouts', async ({
  browserName,
}, testInfo) => {
  void browserName
  const fixture = await createMaterialFixture()
  const { electronApp, window } = await launchApp()
  try {
    await seedMaterialFixture(window, fixture)
    await window.locator('.react-flow__controls-fitview').click()
    const original = await identity(window)
    expect(original.sessionId).toBeTruthy()
    const terminals = window.locator('.react-flow__node .terminal-node__terminal')
    const count = await terminals.count()
    // An expando verifies the same DOM/editor object survives disclosure.
    await window
      .locator('.document-node .monaco-editor')
      .evaluate(element => element.setAttribute('data-collapse-identity', 'kept'))
    for (const kind of MATERIAL_NODE_KINDS) {
      const node = window.locator(`[data-id="pixel-material-${kind}"]`)
      await node.getByTestId('node-collapse').click()
      await expect(window.getByTestId(`collapsed-node-pixel-material-${kind}`)).toBeVisible()
      await expect
        .poll(
          () =>
            node.evaluate(element => ({
              width: (element as HTMLElement).offsetWidth,
              height: (element as HTMLElement).offsetHeight,
            })),
          { message: `${kind} display frame settles to its compact dimensions` },
        )
        .toEqual(CARD)
    }
    expect(await terminals.count()).toBe(count)
    expect(await identity(window)).toEqual(original)
    const compactTerminal = window.getByTestId(`collapsed-node-${MATERIAL_TERMINAL}`)
    const terminalNode = window.locator(`[data-id="${MATERIAL_TERMINAL}"]`)
    await compactTerminal.getByTestId('node-expand').click({ modifiers: ['Shift'] })
    await expect(compactTerminal).toBeVisible()
    await expect(terminalNode).toHaveClass(/selected/)
    await compactTerminal.getByTestId('node-expand').click({ modifiers: ['Shift'] })
    await expect(terminalNode).not.toHaveClass(/selected/)
    await compactTerminal.getByTestId('node-expand').click()
    await expect(compactTerminal).toBeHidden()
    expect(await identity(window)).toEqual(original)
    await window.locator(`[data-id="${MATERIAL_TERMINAL}"]`).getByTestId('node-collapse').click()
    const sessionId = original.sessionId!
    await window.evaluate(
      async ({ id, command }) => {
        await globalThis.window.opencoveApi.pty.write({ sessionId: id, data: `${command}\r` })
      },
      {
        id: sessionId,
        command: buildNodeEvalCommand(
          "process.stdout.write(['COLLAPSED', 'SESSION', 'CONTINUES'].join('_') + '\\n')",
        ),
      },
    )
    await expect(compactTerminal.locator('.cove-collapsed-card__slot')).toHaveAttribute(
      'data-output-active',
      'true',
    )
    await expect
      .poll(() =>
        window.evaluate(
          async id =>
            (await globalThis.window.opencoveApi.pty.presentationSnapshot({ sessionId: id }))
              .serializedScreen,
          sessionId,
        ),
      )
      .toContain('COLLAPSED_SESSION_CONTINUES')
    expect(
      await window.evaluate(async id => {
        const snapshot = await globalThis.window.opencoveApi.pty.presentationSnapshot({
          sessionId: id,
        })
        return { cols: snapshot.cols, rows: snapshot.rows }
      }, sessionId),
    ).toEqual(original.size)
    if (isE2EDiagnosticsEnabled()) {
      await testInfo.attach('all-window-icons-pixel', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    }

    await window.getByTestId('workspace-space-collapse-arrange-pixel-build-space').click()
    await window.getByTestId('workspace-space-collapse-arrange-pixel-review-space').click()
    await window.locator('.react-flow__controls-fitview').click()
    for (const kind of MATERIAL_NODE_KINDS) {
      await expect(window.getByTestId(`collapsed-node-pixel-material-${kind}`)).toBeInViewport()
    }
    await expect(window.locator('[data-testid^="workspace-space-summary-"]')).toHaveCount(0)
    await expect(
      window.getByTestId('workspace-space-worktree-branch-pixel-review-space'),
    ).toBeVisible()
    if (isE2EDiagnosticsEnabled()) {
      await testInfo.attach('space-compact-windows', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    }
    await expect(compactTerminal).toBeVisible()
    expect(await identity(window)).toEqual(original)
    await compactTerminal.getByTestId('node-expand').click()
    await expect(compactTerminal).toBeHidden()
    await expect(
      window.locator(`[data-id="${MATERIAL_TERMINAL}"] .terminal-node__terminal`),
    ).toBeVisible()
    await expect(window.getByTestId('collapsed-node-pixel-material-agent')).toBeVisible()
    await expect(window.locator('.document-node .monaco-editor')).toHaveAttribute(
      'data-collapse-identity',
      'kept',
    )
    expect(await identity(window)).toEqual(original)

    await window.locator('.react-flow__controls-fitview').click()
    await expect.poll(() => terminalNode.evaluate(element => element.clientWidth)).toBe(420)
    const readNodePositions = () =>
      window.locator('.react-flow__node').evaluateAll(elements =>
        elements.map(element => ({
          id: element.getAttribute('data-id'),
          transform: (element as HTMLElement).style.transform,
        })),
      )
    const before = await readNodePositions()
    await window.getByTestId('workspace-space-collapse-arrange-pixel-build-space').click()
    await expect(compactTerminal).toBeVisible()
    await expect.poll(() => terminalNode.evaluate(element => element.clientWidth)).toBe(CARD.width)
    await expect(window.getByTestId('workspace-space-collapse-pixel-build-space')).toHaveCount(0)
    await expect(window.getByTestId('workspace-space-undo-arrange-pixel-build-space')).toHaveCount(
      0,
    )
    if (isE2EDiagnosticsEnabled()) {
      await testInfo.attach('collapsed-windows-arranged', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    }
    await window.getByTestId('workspace-space-menu-pixel-build-space').click()
    await window.getByTestId('workspace-space-undo-arrange-pixel-build-space').click()
    await expect.poll(readNodePositions).toEqual(before)
    await expect(
      window.locator(`[data-id="${MATERIAL_TERMINAL}"] .terminal-node__terminal`),
    ).toBeVisible()

    // #982: a finished task moves behind the other cards on the next press, and the undo still
    // goes back to the layout from before the first one.
    const roleCard = window.getByTestId('collapsed-node-pixel-material-role')
    const roleNode = window.locator('[data-id="pixel-material-role"]')
    const arrangeReview = window.getByTestId('workspace-space-collapse-arrange-pixel-review-space')
    await roleCard.getByTestId('node-expand').click()
    await expect.poll(() => roleNode.evaluate(element => element.clientWidth)).toBe(420)
    const beforeReview = await readNodePositions()
    // By keyboard: the action bar can lie over the corner of the Space the button is in.
    await arrangeReview.press('Enter')
    await expect(roleCard).toBeVisible()
    const arrangedOnce = await readNodePositions()
    await window.evaluate(async () => {
      await globalThis.window.opencoveApi.controlSurface.invoke({
        kind: 'command',
        id: 'node.update',
        payload: { kind: 'task', nodeId: 'pixel-material-task', data: { status: 'done' } },
      })
    })
    await expect
      .poll(async () => {
        await arrangeReview.press('Enter')
        return await readNodePositions()
      })
      .not.toEqual(arrangedOnce)
    await window.getByTestId('workspace-space-menu-pixel-review-space').click()
    await window.getByTestId('workspace-space-undo-arrange-pixel-review-space').click()
    await expect.poll(readNodePositions).toEqual(beforeReview)

    await openPixelAppearance(window)
    await selectCoveOption(window, 'settings-ui-theme', 'light')
    await window.locator('.settings-panel__close').click()
    if (isE2EDiagnosticsEnabled()) {
      await testInfo.attach('collapse-light', {
        body: await window.screenshot(),
        contentType: 'image/png',
      })
    }
    await window.reload({ waitUntil: 'domcontentloaded' })
    await expect(window.getByTestId('collapsed-node-pixel-material-agent')).toBeVisible()
    await expect(window.getByTestId('collapsed-node-pixel-material-document')).toBeVisible()
  } catch (error) {
    await attachFailureFrame(window, test.info())
    throw error
  } finally {
    await electronApp.close()
    await fixture.cleanup()
  }
})
