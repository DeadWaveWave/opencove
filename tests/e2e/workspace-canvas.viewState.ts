import { expect, type Page } from '@playwright/test'
import { viewStateStorageKey } from './workspace-canvas.helpers'
import { chooseSettingsUiTheme } from '../helpers/settingsUiTheme'

export type SeedWorkspaceViewOptions = {
  /** Defaults to true, the app default. */
  isMinimapVisible?: boolean
  /** Defaults to null (no active space). */
  activeSpaceId?: string | null
}

export async function seedWorkspaceViewport(
  window: Page,
  workspaceId: string,
  viewport: { x: number; y: number; zoom: number },
  options: SeedWorkspaceViewOptions = {},
): Promise<void> {
  await seedWorkspaceViewports(window, workspaceId, { [workspaceId]: viewport }, options)
}

/** Seeds the stored camera of several workspaces at once; `activeWorkspaceId` is the one shown. */
export async function seedWorkspaceViewports(
  window: Page,
  activeWorkspaceId: string,
  viewports: Record<string, { x: number; y: number; zoom: number }>,
  options: SeedWorkspaceViewOptions = {},
): Promise<void> {
  const state = {
    activeWorkspaceId,
    workspaces: Object.fromEntries(
      Object.entries(viewports).map(([id, viewport]) => [
        id,
        {
          viewport,
          isMinimapVisible: options.isMinimapVisible ?? true,
          activeSpaceId: options.activeSpaceId ?? null,
        },
      ]),
    ),
  }
  // The outgoing renderer can still persist its in-memory viewport after a direct
  // localStorage seed. Write in the new document before hydration reads view state.
  // CDP lets us remove this init script so later reloads restore real user changes.
  const session = await window.context().newCDPSession(window)
  try {
    await session.send('Page.enable')
    const { identifier } = await session.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (window === window.top) {
        window.localStorage.setItem(${JSON.stringify(viewStateStorageKey)}, ${JSON.stringify(JSON.stringify(state))});
      }`,
    })
    try {
      await window.reload({ waitUntil: 'domcontentloaded' })
    } finally {
      await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier })
    }
  } finally {
    await session.detach()
  }
}

export async function readCanvasViewport(
  window: Page,
): Promise<{ x: number; y: number; zoom: number }> {
  return await window.evaluate(() => {
    const viewport = document.querySelector('.react-flow__viewport') as HTMLElement | null
    if (!viewport) {
      return { x: 0, y: 0, zoom: 1 }
    }

    const style = window.getComputedStyle(viewport)
    const transform = style.transform

    const matrixMatch = transform.match(/matrix\(([^)]+)\)/)
    if (matrixMatch) {
      const values = matrixMatch[1].split(',').map(item => Number(item.trim()))
      if (values.length < 6) {
        return { x: 0, y: 0, zoom: 1 }
      }

      const zoom = Number.isFinite(values[0]) ? values[0] : 1
      const x = Number.isFinite(values[4]) ? values[4] : 0
      const y = Number.isFinite(values[5]) ? values[5] : 0

      return { x, y, zoom }
    }

    const matrix3dMatch = transform.match(/matrix3d\(([^)]+)\)/)
    if (!matrix3dMatch) {
      return { x: 0, y: 0, zoom: 1 }
    }

    const values = matrix3dMatch[1].split(',').map(item => Number(item.trim()))
    if (values.length < 16) {
      return { x: 0, y: 0, zoom: 1 }
    }

    const zoom = Number.isFinite(values[0]) ? values[0] : 1
    const x = Number.isFinite(values[12]) ? values[12] : 0
    const y = Number.isFinite(values[13]) ? values[13] : 0

    return { x, y, zoom }
  })
}

export async function readWorkspaceViewState(
  window: Page,
  workspaceId: string,
): Promise<{
  viewport: { x: number; y: number; zoom: number }
  isMinimapVisible: boolean
  activeSpaceId: string | null
} | null> {
  return await window.evaluate(
    ({ key, id }) => {
      const raw = window.localStorage.getItem(key)
      if (!raw) {
        return null
      }

      try {
        const parsed = JSON.parse(raw) as {
          workspaces?: Record<
            string,
            {
              viewport?: { x?: unknown; y?: unknown; zoom?: unknown }
              isMinimapVisible?: unknown
              activeSpaceId?: unknown
            }
          >
        }

        const workspace = parsed.workspaces?.[id]
        if (!workspace) {
          return null
        }

        const viewportRecord = workspace.viewport ?? {}
        const x =
          typeof viewportRecord.x === 'number' && Number.isFinite(viewportRecord.x)
            ? viewportRecord.x
            : 0
        const y =
          typeof viewportRecord.y === 'number' && Number.isFinite(viewportRecord.y)
            ? viewportRecord.y
            : 0
        const zoom =
          typeof viewportRecord.zoom === 'number' &&
          Number.isFinite(viewportRecord.zoom) &&
          viewportRecord.zoom > 0
            ? viewportRecord.zoom
            : 1

        const isMinimapVisible =
          typeof workspace.isMinimapVisible === 'boolean' ? workspace.isMinimapVisible : true

        const activeSpaceId =
          typeof workspace.activeSpaceId === 'string' && workspace.activeSpaceId.trim().length > 0
            ? workspace.activeSpaceId
            : null

        return {
          viewport: { x, y, zoom },
          isMinimapVisible,
          activeSpaceId,
        }
      } catch {
        return null
      }
    },
    { key: viewStateStorageKey, id: workspaceId },
  )
}

export async function selectCoveOption(
  window: Page,
  testId: string,
  optionValue: string,
): Promise<void> {
  if (testId === 'settings-ui-theme') {
    await chooseSettingsUiTheme(window, optionValue)
    await expect(window.locator('html')).toHaveAttribute('data-cove-theme-id', optionValue)
    return
  }
  const trigger = window.locator(`[data-testid="${testId}-trigger"]`)
  await expect(trigger).toBeVisible()
  await trigger.click()

  const menu = window.locator(`[data-testid="${testId}-menu"]`)
  await expect(menu).toBeVisible()
  const option = menu.locator(
    `[data-cove-select-option-value="${optionValue.replaceAll('"', '\\"')}"]`,
  )
  await expect(option).toBeVisible()

  // In offscreen/inactive Electron runs, pointer hit-testing can flake when the menu is
  // repositioned during scroll or closed quickly by React state updates. Selecting via
  // keyboard avoids those edge cases and exercises the same behavior as real usage.
  await option.focus()
  await window.keyboard.press('Enter')
  await expect(menu).toBeHidden()
  await expect(window.locator(`[data-testid="${testId}"]`)).toHaveValue(optionValue)
}
