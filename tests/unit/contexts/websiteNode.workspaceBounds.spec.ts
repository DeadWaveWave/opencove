import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  resolveViewportState,
  resolveWebsiteWorkspaceBounds,
} from '../../../src/contexts/workspace/presentation/renderer/components/WebsiteNode.helpers'

function append(className: string, rect: DOMRect): HTMLDivElement {
  const element = document.createElement('div')
  element.className = className
  document.body.append(element)
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(rect)
  return element
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('the area a website may cover', () => {
  // A collapsed sidebar keeps its border, 1px wide, over the edge of the workspace.
  it('leaves out the border of a collapsed sidebar and keeps the website visible', () => {
    append('workspace-main', new DOMRect(0, 40, 1200, 760))
    append('workspace-sidebar', new DOMRect(0, 40, 1, 760))
    const website = append('website', new DOMRect(300, 200, 500, 300))

    expect(resolveWebsiteWorkspaceBounds(website)).toEqual({
      x: 1,
      y: 40,
      width: 1199,
      height: 760,
    })
    expect(resolveViewportState(website, 1)?.bounds).toEqual({
      x: 300,
      y: 200,
      width: 500,
      height: 300,
    })
  })

  it('leaves out a header that lies over the top of the workspace', () => {
    append('workspace-main', new DOMRect(0, 0, 1200, 800))
    append('app-header', new DOMRect(0, 0, 1200, 40))

    expect(resolveWebsiteWorkspaceBounds(null)).toEqual({ x: 0, y: 40, width: 1200, height: 760 })
  })
})
