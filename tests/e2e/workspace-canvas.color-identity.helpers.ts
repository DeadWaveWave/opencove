import { isE2EDiagnosticsEnabled } from './diagnostics'
import { expect, type Page, type TestInfo } from '@playwright/test'
import type { LabelColor } from '../../src/shared/types/labelColor'
import {
  buildNodeEvalCommand,
  clickHeaderDragSurface,
  selectCoveOption,
} from './workspace-canvas.helpers'
import {
  createMaterialFixture,
  MATERIAL_NODE_KINDS,
  MATERIAL_TERMINAL,
  MATERIAL_WORKSPACE,
  seedMaterialFixture,
} from './workspace-canvas.spatial-pixel.materials.fixture'

export const IDENTITY_COLORS: Record<(typeof MATERIAL_NODE_KINDS)[number], LabelColor> = {
  terminal: 'orange',
  agent: 'purple',
  task: 'green',
  document: 'blue',
  note: 'yellow',
  role: 'red',
  website: 'gray',
  image: 'green',
}
export const nodeSelector = (kind: string) => `.react-flow__node[data-id="pixel-material-${kind}"]`
export const headerSelector = (kind: string) =>
  `.${kind === 'agent' ? 'terminal' : kind}-node__header`

export async function createIdentityFixture() {
  const fixture = await createMaterialFixture()
  for (const node of fixture.nodes) {
    node.labelColorOverride = IDENTITY_COLORS[node.kind as keyof typeof IDENTITY_COLORS]
  }
  return fixture
}

export async function seedIdentityFixture(
  page: Page,
  fixture: Awaited<ReturnType<typeof createMaterialFixture>>,
) {
  await seedMaterialFixture(page, fixture)
  await expect(page.locator(`${nodeSelector('agent')} .terminal-node__title-prefix`)).toHaveCount(0)
  const icon = page.locator(`${nodeSelector('agent')} [data-cove-node-kind-icon="agent"]`).first()
  await expect(icon).toBeVisible()
  await expect(icon).toHaveAttribute('data-agent-provider', 'codex')
  await expect(icon).not.toHaveAttribute('data-cove-pixel-glyph')
}

export async function clearCanvasSelection(page: Page) {
  const rect = await page.locator('.workspace-canvas').boundingBox()
  if (!rect) {
    throw new Error('Workspace canvas is missing')
  }
  await page.mouse.click(rect.x + rect.width - 8, rect.y + rect.height - 16)
}

export async function selectIdentityTheme(page: Page, theme: string) {
  await page.getByTestId('app-header-settings').click()
  await page.getByTestId('settings-section-nav-appearance').click()
  await selectCoveOption(page, 'settings-ui-theme', theme)
  await expect(page.locator('html')).toHaveAttribute('data-cove-theme-id', theme)
  await page.locator('.settings-panel__close').click()
  await clearCanvasSelection(page)
}

export async function changeNodeIdentity(
  page: Page,
  kind: 'terminal' | 'document',
  color: LabelColor | 'none',
) {
  const node = page.locator(nodeSelector(kind))
  const header = node.locator(headerSelector(kind))
  if (kind === 'document') {
    // Document uses its real header surface, without a dedicated drag-surface child.
    await header.click({ position: { x: 12, y: 17 } })
  } else {
    await clickHeaderDragSurface(header)
  }
  await expect(node).toHaveClass(/selected/)
  await header.click({ button: 'right', position: { x: 120, y: 17 } })
  await page.getByTestId('workspace-selection-label-color').click()
  await page.getByTestId(`workspace-selection-label-color-${color}`).click()
  if (color === 'none') {
    await expect(node).not.toHaveAttribute('data-cove-label-color')
  } else {
    await expect(node).toHaveAttribute('data-cove-label-color', color)
  }
  await clearCanvasSelection(page)
}

export async function readNodeIdentity(page: Page) {
  return await page.evaluate(
    kinds => {
      const rgba = (color: string): number[] => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 1
        const context = canvas.getContext('2d')!
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
        return [...context.getImageData(0, 0, 1, 1).data]
      }
      const luminance = (color: number[]) =>
        color.slice(0, 3).reduce((sum, channel, index) => {
          const value = channel / 255
          return (
            sum +
            (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4) *
              [0.2126, 0.7152, 0.0722][index]
          )
        }, 0)
      const composite = (front: number[], back: number[]) =>
        front
          .slice(0, 3)
          .map((channel, index) => (channel * front[3]) / 255 + back[index] * (1 - front[3] / 255))
      const contrast = (text: number[], surface: number[]) => {
        const ink = luminance(composite(text, surface))
        const background = luminance(surface)
        return (Math.max(ink, background) + 0.05) / (Math.min(ink, background) + 0.05)
      }
      const bodySelectors: Record<string, string> = {
        terminal: '.terminal-node__terminal',
        agent: '.terminal-node__terminal',
        task: '[data-testid="task-node-inline-requirement-input"]',
        document: '.document-node__body',
        note: '.note-node__body',
        role: '.role-node__input',
        website: '.website-node__body',
        image: '.image-node__img',
      }
      return kinds.map(kind => {
        const wrapper = document.querySelector<HTMLElement>(
          `.react-flow__node[data-id="pixel-material-${kind}"]`,
        )!
        const frame = wrapper.querySelector<HTMLElement>(
          `.${kind === 'agent' ? 'terminal' : kind}-node`,
        )!
        const header = frame.querySelector<HTMLElement>(
          `.${kind === 'agent' ? 'terminal' : kind}-node__header`,
        )
        const body = frame.querySelector<HTMLElement>(bodySelectors[kind]) ?? frame
        const style = getComputedStyle(frame)
        const headerStyle = getComputedStyle(header ?? frame)
        const bodyStyle = getComputedStyle(body)
        const ribbon = getComputedStyle(header ?? frame, '::before')
        const title =
          header?.querySelector<HTMLElement>(
            '.node-title-editor__display-text, .role-node__title, input',
          ) ??
          header ??
          frame
        const titleColor = getComputedStyle(title).color
        const identityColor = headerStyle.getPropertyValue('--cove-node-identity-color').trim()
        const surface = rgba(style.backgroundColor)
        const text = rgba(titleColor)
        const icon = wrapper.querySelector<SVGElement>('[data-cove-node-kind-icon]')
        return {
          kind,
          label: wrapper.dataset.coveLabelColor ?? null,
          identity: {
            color: identityColor,
            secondary: headerStyle.getPropertyValue('--cove-node-identity-secondary').trim(),
            tertiary: headerStyle.getPropertyValue('--cove-node-identity-tertiary').trim(),
          },
          themePalette: ['blue', 'cyan', 'mint'].map(color =>
            headerStyle.getPropertyValue(`--cove-pixel-${color}`).trim(),
          ),
          labelColor: headerStyle.getPropertyValue('--cove-label-color').trim(),
          headerImage: header ? headerStyle.backgroundImage : null,
          ribbonImage: ribbon.backgroundImage,
          ribbonIsLabelColor:
            rgba(ribbon.backgroundColor).join() ===
            rgba(headerStyle.getPropertyValue('--cove-label-color').trim()).join(),
          ribbonHeight: Number.parseFloat(ribbon.height),
          ribbonWidth: Number.parseFloat(ribbon.width),
          family: document.documentElement.dataset.coveFamily ?? null,
          headerKind: header?.dataset.coveKind ?? null,
          tileKind:
            header?.querySelector<HTMLElement>('[data-cove-part="kind-tile"]')?.dataset.kind ??
            null,
          neutralBorder: style.getPropertyValue('--cove-node-border').trim(),
          border: style.borderTopColor,
          borderWidth: style.borderTopWidth,
          body: {
            color: bodyStyle.color,
            background: bodyStyle.backgroundColor,
            image: bodyStyle.backgroundImage,
          },
          contrast: contrast(text, surface),
          contrastSource: { titleColor, surface: style.backgroundColor },
          aiGlyphColor: rgba(
            style.getPropertyValue('--cove-kind-ai-glyph').trim() ||
              style.getPropertyValue('--cove-text-muted').trim(),
          ),
          icon: icon
            ? {
                kind: icon.dataset.coveNodeKindIcon,
                glyph: icon.getAttribute('data-cove-pixel-glyph'),
                provider: icon.getAttribute('data-agent-provider'),
                color: rgba(getComputedStyle(icon).color),
                fill: icon.getAttribute('fill'),
                shapeRendering: icon.getAttribute('shape-rendering'),
                width: Number.parseFloat(getComputedStyle(icon).width),
                tile: icon.parentElement?.matches('[data-cove-part="kind-tile"]')
                  ? Number.parseFloat(getComputedStyle(icon.parentElement).width)
                  : null,
                pointer: getComputedStyle(icon).pointerEvents,
                hidden: icon.getAttribute('aria-hidden'),
                focusable: icon.getAttribute('focusable'),
              }
            : null,
        }
      })
    },
    [...MATERIAL_NODE_KINDS],
  )
}

export async function terminalIdentity(page: Page) {
  return await page.evaluate(id => {
    const api = window.__opencoveTerminalSelectionTestApi
    const body = document.querySelector<HTMLElement>(`[data-id="${id}"] .terminal-node__terminal`)
    return {
      sessionId: api?.getRuntimeSessionId(id),
      instanceId: api?.getRenderMetrics(id)?.instanceId,
      size: api?.getSize(id),
      body: body ? { width: body.clientWidth, height: body.clientHeight } : null,
    }
  }, MATERIAL_TERMINAL)
}

export async function printIdentityMarker(page: Page) {
  const terminal = page.locator(`${nodeSelector('terminal')} .terminal-node`)
  await terminal.locator('.xterm').click()
  await expect(terminal.locator('.xterm-helper-textarea')).toBeFocused()
  const stamp = Date.now().toString(36)
  const marker = `COLOR_READY_${stamp}`
  await page.keyboard.type(
    buildNodeEvalCommand(
      `process.stdout.write(['COLOR','READY','${stamp}'].join('_')+String.fromCharCode(10))`,
    ),
  )
  await page.keyboard.press('Enter')
  await expect(terminal).toContainText(marker)
  await clearCanvasSelection(page)
}

export async function persistedLabels(page: Page) {
  return await page.evaluate(async id => {
    const raw = await window.opencoveApi.persistence.readWorkspaceStateRaw()
    const state = raw
      ? (JSON.parse(raw) as {
          workspaces?: Array<{
            id: string
            nodes?: Array<{ id: string; labelColorOverride?: string | null }>
          }>
        })
      : null
    return Object.fromEntries(
      (state?.workspaces?.find(workspace => workspace.id === id)?.nodes ?? []).map(node => [
        node.id,
        node.labelColorOverride ?? null,
      ]),
    )
  }, MATERIAL_WORKSPACE)
}

export async function attachIdentityFrame(page: Page, testInfo: TestInfo, name: string) {
  if (!isE2EDiagnosticsEnabled()) {
    return
  }
  const screenshot = testInfo.outputPath(`${name}.png`)
  await page.screenshot({ path: screenshot, animations: 'disabled' })
  await testInfo.attach(name, { path: screenshot, contentType: 'image/png' })
}

/** Each Space as it is drawn now: its plane, and its caption or its card. Boxes are in screen px. */
export async function readSpaceIdentity(page: Page) {
  return await page.locator('.workspace-space-region').evaluateAll(regions =>
    regions.map(region => {
      const id = (region as HTMLElement).dataset.testid!.replace('workspace-space-region-', '')
      const find = (testId: string) =>
        document.querySelector<HTMLElement>(`[data-testid="${testId}-${id}"]`)
      const box = (element: Element) => {
        const rect = element.getBoundingClientRect()
        return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
      }
      const screenFont = (element: HTMLElement) =>
        (Number.parseFloat(getComputedStyle(element).fontSize) *
          element.getBoundingClientRect().height) /
        element.offsetHeight
      const style = getComputedStyle(region)
      const caption = find('workspace-space-caption')!
      const row = caption.querySelector<HTMLElement>('.workspace-space-caption__row')!
      const name = find('workspace-space-label')
      const branch = find('workspace-space-worktree-branch')
      const card = find('canvas-space-card')
      return {
        id,
        label: (region as HTMLElement).dataset.coveLabelColor ?? null,
        background: style.backgroundImage,
        blur: style.backdropFilter,
        shadow: style.boxShadow,
        frame: box(region),
        caption: {
          visible: getComputedStyle(row).visibility === 'visible',
          box: box(row),
          font: name ? screenFont(name) : null,
          square: getComputedStyle(caption.querySelector('.workspace-space-caption__square')!)
            .backgroundColor,
        },
        card: card
          ? {
              box: box(card),
              font: screenFont(find('canvas-space-card-open')!),
              square: getComputedStyle(card.querySelector('.canvas-space-card__square')!)
                .backgroundColor,
            }
          : null,
        branch: branch ? { kind: branch.dataset.branchKind, value: branch.textContent } : null,
      }
    }),
  )
}

/** Use ordinary mouse-mode pane dragging; restore after overview evidence. */
export async function centerIdentityCanvas(page: Page): Promise<() => Promise<void>> {
  const bounds = await page.locator('.workspace-canvas').evaluate(canvas => {
    const rect = canvas.getBoundingClientRect()
    const regions = [...canvas.querySelectorAll('.workspace-space-region')].map(region =>
      region.getBoundingClientRect(),
    )
    const left = Math.min(...regions.map(region => region.left))
    const right = Math.max(...regions.map(region => region.right))
    const top = Math.min(...regions.map(region => region.top))
    const bottom = Math.max(...regions.map(region => region.bottom))
    return {
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      dx: (rect.left + rect.right - left - right) / 2,
      dy: (rect.top + rect.bottom - top - bottom) / 2,
    }
  })
  const pan = async (dx: number, dy: number) => {
    const x = dx > 0 ? bounds.left + 4 : bounds.right - 4
    const y = dy > 0 ? bounds.top + 4 : bounds.bottom - 4
    await page.mouse.move(x, y)
    await page.mouse.down({ button: 'left' })
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up({ button: 'left' })
    // After a drag d3-drag swallows every click until its own zero timer has run; this one is next.
    await page.evaluate(() => new Promise(resolve => window.setTimeout(resolve, 0)))
  }
  await pan(bounds.dx, bounds.dy)
  return () => pan(-bounds.dx, -bounds.dy)
}
