import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  clearAndSeedWorkspace,
  launchApp,
  removePathWithRetry,
  testWorkspacePath,
} from './workspace-canvas.helpers'
import {
  printTerminalLinkFixture,
  terminalLinkCellPoint,
} from './workspace-canvas.terminal-links.helpers'
import { recordTerminalLinkEvents } from './workspace-canvas.terminal-links.diagnostics'

test('opens both halves of an edge-filled hard-wrapped path and keeps non-edge rows separate', async ({
  browserName: _browserName,
}, testInfo) => {
  const directory = path.join(testWorkspacePath, 'artifacts', 'e2e', 'terminal-links', randomUUID())
  const filePath = path.join(directory, 'Sources', 'ACPClient.swift')
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, 'hard wrap destination\n')
  const { electronApp, window } = await launchApp()
  const nodeId = 'terminal-hard-wrap'
  let finishDiagnostics: Awaited<ReturnType<typeof recordTerminalLinkEvents>> | undefined
  let failed = false
  try {
    await clearAndSeedWorkspace(
      window,
      [
        {
          id: nodeId,
          title: nodeId,
          position: { x: 80, y: 80 },
          width: 720,
          height: 420,
          executionDirectory: testWorkspacePath,
        },
      ],
      { settings: { language: 'en', canvasInputMode: 'mouse' } },
    )
    finishDiagnostics = await recordTerminalLinkEvents(window, nodeId)
    await expect(window.locator(`[data-id="${nodeId}"] .terminal-node__terminal`)).toHaveAttribute(
      'aria-busy',
      'false',
    )
    await expect
      .poll(() =>
        window.evaluate(id => {
          const api = window.__opencoveTerminalSelectionTestApi
          const size = api?.getSize(id)
          const proposed = api?.getProposedGeometry(id)
          return !!size && !!proposed && size.cols === proposed.cols && size.rows === proposed.rows
        }, nodeId),
      )
      .toBe(true)
    const cols = await window.evaluate(
      id => window.__opencoveTerminalSelectionTestApi!.getSize(id)!.cols,
      nodeId,
    )
    const upper = filePath.slice(0, filePath.indexOf('Sources') + 1)
    const lower = `${filePath.slice(upper.length)}:1:1）。`
    const prefix = '- 说明（'
    const padding = (cols - ((8 + upper.length) % cols)) % cols
    const upperRows = (8 + padding + upper.length) / cols
    const joined = `${prefix}${' '.repeat(padding)}${upper}\r\n  ${lower}`
    // Ensure the negative case is genuinely away from the edge on every terminal width.
    const negativePadding = (cols - 5 - ((8 + upper.length) % cols) + cols) % cols
    const negative = `${prefix}${' '.repeat(negativePadding)}${upper}\r\n  ${lower}`
    const negativeStart = upperRows + 3
    const negativeLower = negativeStart + Math.ceil((8 + negativePadding + upper.length) / cols)
    await printTerminalLinkFixture(window, nodeId, `${joined}\r\n\r\n${negative}\r\n`)
    const geometry = await window.evaluate(
      id => ({
        size: window.__opencoveTerminalSelectionTestApi?.getSize(id),
        buffer: window.__opencoveTerminalSelectionTestApi?.getBufferText(id, ''),
      }),
      nodeId,
    )
    await testInfo.attach('hard-wrap-buffer', {
      body: JSON.stringify({ cols, upperRows, negativeLower, ...geometry }),
      contentType: 'application/json',
    })
    expect(geometry.size?.cols).toBe(cols)
    const negativePoint = await terminalLinkCellPoint(window, nodeId, 5, negativeLower)
    await window.mouse.click(negativePoint.x, negativePoint.y)
    const actions = window.locator('[data-testid="terminal-link-actions"][role="dialog"]')
    await expect(actions).toBeVisible()
    await expect(actions.locator('.terminal-link-card__target')).toHaveText(
      filePath.slice(upper.length),
    )
    await expect(actions.getByRole('button', { name: 'Open file', exact: true })).toBeDisabled()
    await window.keyboard.press('Escape')

    for (const [column, row] of [
      [5, upperRows + 1],
      [cols, upperRows],
    ]) {
      // Fit View is queued for a render frame. Hovering before it moves the screen can
      // enter then leave this cell; xterm ignores subsequent moves to that same cell.
      // Wait for actionability without hovering a link, then measure the stable screen.
      await window.locator(`[data-id="${nodeId}"] .xterm-screen`).hover({ trial: true })
      await expect
        .poll(async () => {
          const hit = await terminalLinkCellPoint(window, nodeId, column!, row!)
          await window.mouse.move(hit.x, hit.y)
          return window
            .locator('.terminal-link-status')
            .textContent({ timeout: 1000 })
            .catch(() => '')
        })
        .toContain(filePath)
      const point = await terminalLinkCellPoint(window, nodeId, column!, row!)
      await window.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control')
      try {
        await window.mouse.click(point.x, point.y)
      } finally {
        await window.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control')
      }
      const document = window.locator('.document-node')
      await expect(document).toHaveCount(1)
      await expect(document.locator('.monaco-editor')).toContainText('hard wrap destination')
      await expect(
        window.locator('[data-testid="terminal-link-actions"][role="dialog"]'),
      ).toBeHidden()
      await window.locator('.react-flow__controls-fitview').click()
    }
    await testInfo.attach('hard-wrap-links', {
      body: await window.screenshot(),
      contentType: 'image/png',
    })
  } catch (error) {
    failed = true
    throw error
  } finally {
    try {
      await finishDiagnostics?.(testInfo, failed)
    } finally {
      await electronApp.close()
      await removePathWithRetry(directory)
    }
  }
})
