import { afterEach, expect, it, vi } from 'vitest'
import { resolveCanvasFitPadding, resolveCoveredEdges } from './fitCanvasPresentation'

afterEach(() => {
  document.body.replaceChildren()
})

/** The canvas is 1000 by 800; a control of this size floats 12px from its bottom right corner. */
function floatInCorner(width: number, height: number): void {
  document.body.innerHTML =
    '<div class="workspace-canvas-chrome"><div class="workspace-canvas-chrome__corner"></div></div>'
  const place = (selector: string, rect: DOMRect) =>
    vi.spyOn(document.querySelector(selector)!, 'getBoundingClientRect').mockReturnValue(rect)
  place('.workspace-canvas-chrome', new DOMRect(0, 0, 1000, 800))
  place('.workspace-canvas-chrome__corner', new DOMRect(988 - width, 788 - height, width, height))
}

it('keeps only the margin while the controls are in the shell', () => {
  expect(resolveCoveredEdges()).toEqual({ right: 0, bottom: 0 })
  expect(resolveCanvasFitPadding()).toEqual({
    top: '48px',
    right: '48px',
    bottom: '48px',
    left: '48px',
  })
})

it('gives a floating navigator the edge that costs the windows less', () => {
  floatInCorner(200, 40)
  expect(resolveCoveredEdges()).toEqual({ right: 0, bottom: 20 })
  floatInCorner(120, 300)
  expect(resolveCoveredEdges()).toEqual({ right: 100, bottom: 0 })
  expect(resolveCanvasFitPadding()).toMatchObject({ right: '148px', bottom: '48px' })
})
