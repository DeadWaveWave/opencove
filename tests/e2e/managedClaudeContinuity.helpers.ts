export { holdPrepare, releasePrepare } from './managedClaudePreparationHold'
import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, type Page } from '@playwright/test'
import { waitForControlSurfaceConnection } from './controlSurfaceConnection.helpers'

export async function syntheticRebind(
  userDataDir: string,
  home: string,
  workspace: string,
  nodeId: string,
  priorId: string,
) {
  const nextId = randomUUID()
  // The artificial provider requires a real test transcript before it will resume B.
  const directory = path.join(
    home,
    '.claude',
    'projects',
    path.resolve(workspace).replace(/[^A-Za-z0-9]/gu, '-'),
  )
  const transcript = await readFile(path.join(directory, `${priorId}.jsonl`), 'utf8')
  await writeFile(path.join(directory, `${nextId}.jsonl`), transcript.replaceAll(priorId, nextId))
  const connection = await waitForControlSurfaceConnection(userDataDir)
  const response = await fetch(`${connection.endpoint}/_test/managed-claude-rebind`, {
    method: 'POST',
    headers: { authorization: `Bearer ${connection.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ nodeId, resumeSessionId: nextId }),
  })
  expect(response.status).toBe(200)
  expect(await response.json()).toMatchObject({ status: 'committed', revision: expect.any(Number) })
  return nextId
}

/** Assert the client's visible Current marker, independently of PTY liveness and test probes. */
export async function expectConversation(page: Page, nodeId: string, resumeSessionId: string) {
  const node = page.locator(`[data-id="${nodeId}"]`)
  const control = node.getByTestId('terminal-node-session-list')
  const readHit = () =>
    control.evaluate(button => {
      const rect = button.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return {
        receivesPointer: hit !== null && button.contains(hit),
        control: rect.toJSON(),
        viewport: { width: innerWidth, height: innerHeight },
        blocker: hit?.closest('[data-testid]')?.getAttribute('data-testid') ?? hit?.tagName,
        nodeTransform: button.closest('.react-flow__node')?.getAttribute('style'),
        viewportTransform: document.querySelector('.react-flow__viewport')?.getAttribute('style'),
        busy: button
          .closest('.react-flow__node')
          ?.querySelector('.terminal-node__terminal')
          ?.getAttribute('aria-busy'),
      }
    })
  // Layout is shared, but Desktop and Web have independent viewports. A Web drag
  // can leave Desktop's control beneath its docked sidebar (or outside its window).
  if (!(await readHit()).receivesPointer) {
    await page.locator('.react-flow__controls-fitview').click()
    // From afar a card stands for the window, and from further away the card of its Space names it.
    // Pressing either brings the window and its header close.
    const card = page.getByTestId(`workspace-far-tile-${nodeId}`)
    const spaceCardRow = page.getByTestId(`canvas-space-card-agent-${nodeId}`)
    const readCamera = () =>
      page.evaluate(() => document.querySelector('.react-flow__viewport')?.getAttribute('style'))
    let camera: string | null | undefined = null
    await expect
      .poll(
        async () => {
          // What is under the pointer while the camera flies is not what it flies to.
          const previous = camera
          camera = await readCamera()
          if (camera !== previous) {
            return false
          }
          const target = (await spaceCardRow.count()) > 0 ? spaceCardRow : card
          const box = (await target.count()) > 0 ? await target.boundingBox() : null
          if (box) {
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
          }
          return (await readHit()).receivesPointer
        },
        { intervals: [500] },
      )
      .toBe(true)
  }
  await expect
    .poll(
      async () => {
        const hit = await readHit()
        return hit.receivesPointer ? null : hit
      },
      { message: 'Session control must receive a real pointer' },
    )
    .toBeNull()
  await control.click()
  try {
    const menu = page.getByTestId('terminal-node-session-menu')
    await expect(menu).toBeVisible({ timeout: 30_000 })
    const current = menu.getByTestId(`terminal-node-session-menu-item-${resumeSessionId}`)
    await expect(current).toBeDisabled({ timeout: 30_000 })
    await expect(current.locator('.terminal-node__session-menu-item-badge')).toBeVisible({
      timeout: 30_000,
    })
  } finally {
    await page.keyboard.press('Escape')
  }
}
