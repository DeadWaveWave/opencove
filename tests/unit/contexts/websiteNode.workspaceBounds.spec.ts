// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveViewportState,
  resolveWebsiteWorkspaceBounds,
} from '@contexts/workspace/presentation/renderer/components/WebsiteNode.helpers'

function mount(className: string, rect: DOMRect, parent: Element = document.body): HTMLDivElement {
  const element = document.createElement('div')
  element.className = className
  // A real DOMRect: its values are prototype getters, so a copy by spread is empty.
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect)
  parent.append(element)
  return element
}

/** The shell as laid out by its grid: header in row 1, sidebar and canvas side by side in row 2. */
function mountShell({ sidebarWidth, mainLeft }: { sidebarWidth: number; mainLeft: number }) {
  mount('app-header', new DOMRect(0, 0, 1440, 44))
  mount('workspace-sidebar', new DOMRect(0, 44, sidebarWidth, 856))
  const main = mount('workspace-main', new DOMRect(mainLeft, 44, 1440 - mainLeft, 856))
  return mount('website-node__viewport', new DOMRect(300, 20, 500, 300), main)
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('website window workspace bounds', () => {
  it.each([
    { layout: 'docked', sidebarWidth: 332, mainLeft: 332, visibleX: 332 },
    { layout: 'sliding shut', sidebarWidth: 121, mainLeft: 120, visibleX: 300 },
    // The collapsed column is 0 px wide, but the sidebar keeps its 1 px border.
    { layout: 'collapsed', sidebarWidth: 1, mainLeft: 0, visibleX: 300 },
  ])(
    'clips the page to the canvas area while the sidebar is $layout',
    ({ sidebarWidth, mainLeft, visibleX }) => {
      const viewport = mountShell({ sidebarWidth, mainLeft })

      expect(resolveWebsiteWorkspaceBounds(viewport)).toEqual({
        x: mainLeft,
        y: 44,
        width: 1440 - mainLeft,
        height: 856,
      })
      expect(resolveViewportState(viewport, 1)?.bounds).toEqual({
        x: visibleX,
        y: 44,
        width: 800 - visibleX,
        height: 276,
      })
    },
  )

  it('falls back to the window only when no canvas area is mounted', () => {
    const viewport = mount('website-node__viewport', new DOMRect(300, 20, 500, 300))

    expect(resolveWebsiteWorkspaceBounds(viewport)).toEqual({
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    })
  })

  it('has no bounds while the canvas area has no size', () => {
    const main = mount('workspace-main', new DOMRect(0, 0, 0, 0))
    const viewport = mount('website-node__viewport', new DOMRect(300, 20, 500, 300), main)

    expect(resolveWebsiteWorkspaceBounds(viewport)).toBeNull()
  })
})
