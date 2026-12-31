// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveViewportFocusRatio,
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

describe('how far a page lies from the middle of the canvas', () => {
  /** One window of 500 px on a canvas of 800 px: a toolbar, a list or a question if open, the page. */
  function mountWindow({ top, listHeight }: { top: number; listHeight: number }): HTMLDivElement {
    const main = mount('workspace-main', new DOMRect(0, 0, 1000, 800))
    const surface = mount('website-node__surface', new DOMRect(250, top, 500, 500), main)
    mount('website-node__browser-tools', new DOMRect(250, top + 40, 500, 40), surface)
    const pageTop = top + 80 + listHeight
    return mount(
      'website-node__viewport',
      new DOMRect(250, pageTop, 500, top + 500 - pageTop),
      surface,
    )
  }

  it('is measured from the middle of the page', () => {
    expect(resolveViewportFocusRatio(mountWindow({ top: 110, listHeight: 0 }))).toBeCloseTo(0)
    expect(resolveViewportFocusRatio(mountWindow({ top: 410, listHeight: 0 }))).toBeCloseTo(0.75)
  })

  // A page far from the middle is released and shown as a picture. An open list takes the upper part
  // of the page's place; the window does not move, so that must not release its page.
  it.each([50, 300])('stays the same while a list of %i px is open above the page', listHeight => {
    expect(resolveViewportFocusRatio(mountWindow({ top: 410, listHeight }))).toBeCloseTo(0.75)
  })
})
