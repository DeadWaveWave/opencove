import { expect, type Locator } from '@playwright/test'

// #899: no notice changes the box xterm fits into. The body starts right under the title bar and
// fills the rest of the window, whatever notices show. Layout pixels (offset sizes) and computed
// margins only, so canvas zoom and fractional scale cannot change the answer.
export async function expectBodyFillsWindowUnderTitleBar(node: Locator): Promise<void> {
  const measure = await node.evaluate(element => {
    const header = element.querySelector<HTMLElement>('[data-cove-part="window-header"]')
    const body = element.querySelector<HTMLElement>(':scope > .terminal-node__body')
    if (!header || !body || !(element instanceof HTMLElement)) {
      return null
    }
    const style = getComputedStyle(body)
    const marginTop = Number.parseFloat(style.marginTop)
    const marginBottom = Number.parseFloat(style.marginBottom)
    return {
      gapBelowTitleBar: body.offsetTop - (header.offsetTop + header.offsetHeight) - marginTop,
      bodyHeight: body.offsetHeight,
      expectedBodyHeight: element.clientHeight - header.offsetHeight - marginTop - marginBottom,
    }
  })

  expect(measure, 'the window has a title bar and a body').not.toBeNull()
  expect(measure!.gapBelowTitleBar).toBeCloseTo(0, 0)
  expect(Math.abs(measure!.bodyHeight - measure!.expectedBodyHeight)).toBeLessThanOrEqual(1)
}
