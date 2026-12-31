import { expect, test } from '@playwright/test'
import {
  clearAndSeedWorkspace,
  createTestUserDataDir,
  launchApp,
  removePathWithRetry,
} from './workspace-canvas.helpers'

/** Long and without a space, like a path in the reason of a failed save. */
const NEWER_KIND = 'whiteboard_with_layers_and_shared_cursors_and_an_own_background'

/** The raw write is a part of the preload API in test mode only. */
interface RawStateWriter {
  writeWorkspaceStateRaw: (payload: { raw: string }) => Promise<{ ok: boolean }>
}

test('a workspace with a window type of a newer version is refused with the reason and kept as it is', async () => {
  const userDataDir = await createTestUserDataDir()
  const { electronApp, window: page } = await launchApp({ userDataDir, cleanupUserDataDir: false })
  const readStored = () =>
    page.evaluate(() => window.opencoveApi.persistence.readWorkspaceStateRaw())

  const setContentSize = (width: number, height: number) =>
    electronApp.evaluate(
      ({ BrowserWindow }, size) =>
        BrowserWindow.getAllWindows()[0].setContentSize(size.width, size.height, false),
      { width, height },
    )

  try {
    await clearAndSeedWorkspace(
      page,
      [
        {
          id: 'known-note',
          title: 'Known note',
          position: { x: 80, y: 80 },
          width: 320,
          height: 220,
          kind: 'note',
          task: { text: 'still here' },
        },
      ],
      { settings: { language: 'zh-CN' } },
    )
    const state = JSON.parse((await readStored()) ?? 'null')
    state.workspaces[0].nodes.push({
      ...state.workspaces[0].nodes[0],
      id: 'newer-board',
      title: 'Newer board',
      kind: NEWER_KIND,
      task: { strokes: [1, 2, 3] },
    })
    expect(
      await page.evaluate(
        raw =>
          (window.opencoveApi.persistence as unknown as RawStateWriter).writeWorkspaceStateRaw({
            raw,
          }),
        JSON.stringify(state),
      ),
    ).toMatchObject({ ok: true })
    const stored = await readStored()
    expect(stored).toContain('"strokes":[1,2,3]')
    const alert = page.locator('.workspace-sidebar__persist-alert')
    await expect(alert).toContainText('你在这里所做的更改不会被保存。')
    const cutOff = (element: Element) => element.scrollWidth - element.clientWidth
    expect(await alert.evaluate(cutOff)).toBe(0)
    // With the sidebar out of sight it stands under the canvas.
    const row = page.getByTestId('persist-notice-row')
    await expect(row).toHaveCount(0)
    await page.getByTestId('app-header-sidebar-toggle').click()
    await expect(row).toContainText('你在这里所做的更改不会被保存。')
    const [canvas, notice] = await Promise.all([
      page.locator('.workspace-main').boundingBox(),
      row.boundingBox(),
    ])
    expect(canvas!.y + canvas!.height).toBeLessThanOrEqual(notice!.y + 1)
    await page.getByTestId('app-header-sidebar-toggle').click()
    await expect(row).toHaveCount(0)
    // A narrow window has only a drawer for the sidebar.
    const { width, height } = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
    }))
    await setContentSize(400, 480)
    await expect(row).toBeInViewport({ ratio: 1 })
    expect(await row.evaluate(cutOff)).toBe(0)
    await setContentSize(width, height)
    await expect(row).toHaveCount(0)

    await page.reload()
    const startScreen = page.locator('.app-startup-state')
    await expect(startScreen.getByRole('alert')).toHaveText(
      `此工作区由更新版本的 OpenCove 保存（未知的窗口类型：${NEWER_KIND}）。请更新 OpenCove 后再打开。没有更改任何内容。`,
    )
    await expect(startScreen.getByRole('heading')).toHaveText('此工作区需要更新版本的 OpenCove')
    await expect(startScreen.getByRole('button')).toHaveCount(0)

    // Every event that makes the start screen read again leaves the document alone.
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'))
      window.dispatchEvent(new Event('online'))
    })
    await expect(startScreen.getByRole('alert')).toBeVisible()
    expect(await readStored()).toBe(stored)

    // The reason is worth more than the drawing beside it, and what does not fit can be reached.
    await setContentSize(480, 480)
    await expect(startScreen.getByRole('alert')).toBeInViewport({ ratio: 1 })
    await setContentSize(480, 220)
    await expect(startScreen.getByRole('alert')).not.toBeInViewport({ ratio: 1 })
    await startScreen.hover()
    await page.mouse.wheel(0, 1_000)
    await expect(startScreen.getByRole('alert')).toBeInViewport({ ratio: 1 })
  } finally {
    await electronApp.close()
    await removePathWithRetry(userDataDir)
  }
})
