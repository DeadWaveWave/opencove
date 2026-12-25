import type { Page } from '@playwright/test'

export interface SidebarAnimationSample {
  sidebarTransition: string
  sidebarWidth: number
  sidebarVisibility: string
  canvasLeft: number
  shellLeft: number
  sameWorkspaceItem: boolean
  workspaceItemLeft: number
  workspaceItemTop: number
  panelCount: number
}

export interface SidebarAnimationResult {
  startClassName: string
  endClassName: string
  before: SidebarAnimationSample
  samples: SidebarAnimationSample[]
}

export async function readCanvasGeometry(page: Page) {
  return await page.locator('.workspace-canvas').evaluate(element => {
    const rect = element.getBoundingClientRect()
    const viewport = element.querySelector('.react-flow__viewport')
    return {
      left: rect.left,
      width: rect.width,
      viewportTransform: viewport ? getComputedStyle(viewport).transform : '',
    }
  })
}

export async function sampleSidebarToggle(
  page: Page,
  workspaceId: string,
): Promise<SidebarAnimationResult> {
  return await page.evaluate(async id => {
    const sidebar = document.querySelector('.workspace-sidebar')
    const itemBefore = document.querySelector(`[data-testid="workspace-item-${id}"]`)
    const toggle = document.querySelector('[data-testid="app-header-sidebar-toggle"]')
    if (
      !(sidebar instanceof HTMLElement) ||
      !(itemBefore instanceof HTMLElement) ||
      !(toggle instanceof HTMLElement)
    ) {
      throw new Error('Sidebar is not ready for animation measurement')
    }

    const readSample = (): SidebarAnimationSample => {
      const item = document.querySelector(`[data-testid="workspace-item-${id}"]`)
      return {
        sidebarTransition: sidebar.dataset.coveSidebarTransition ?? 'idle',
        sidebarWidth: sidebar.getBoundingClientRect().width,
        sidebarVisibility: getComputedStyle(sidebar).visibility,
        canvasLeft: document.querySelector('.workspace-canvas')!.getBoundingClientRect().left,
        shellLeft: document.querySelector('.app-shell')!.getBoundingClientRect().left,
        sameWorkspaceItem: item === itemBefore,
        workspaceItemLeft: itemBefore.getBoundingClientRect().left,
        workspaceItemTop: itemBefore.getBoundingClientRect().top,
        panelCount: document.querySelectorAll('[data-testid="workspace-sidebar-navigation"]')
          .length,
      }
    }

    const startClassName = sidebar.className
    const before = readSample()
    toggle.click()
    const samples: SidebarAnimationSample[] = []
    await new Promise<void>(resolve => {
      const capture = (): void => {
        samples.push(readSample())
        if (samples.length < 30) {
          requestAnimationFrame(capture)
        } else {
          resolve()
        }
      }
      requestAnimationFrame(capture)
    })
    await new Promise(resolve => setTimeout(resolve, 300))
    samples.push(readSample())
    return { startClassName, endClassName: sidebar.className, before, samples }
  }, workspaceId)
}
