import { describe, expect, it } from 'vitest'
import type { WorkspaceSpaceRect } from '../../../types'
import { resolveSpaceCaptionHeadroom } from './spaceCaptions'

const space = (id: string, rect: WorkspaceSpaceRect) => ({ id, rect })

const rect = (x: number, y: number, width = 800, height = 520) => ({ x, y, width, height })

describe('Space caption headroom', () => {
  it('leaves a Space with nothing above it unbounded', () => {
    expect(resolveSpaceCaptionHeadroom([space('a', rect(0, 0))])).toEqual(new Map())
  })

  it('bounds each Space in a dense grid by the gap to the row above', () => {
    const headroom = resolveSpaceCaptionHeadroom([
      space('top-left', rect(0, 0)),
      space('top-right', rect(850, 0)),
      space('bottom-left', rect(0, 570)),
      space('bottom-right', rect(850, 570)),
    ])
    expect(headroom).toEqual(
      new Map([
        ['bottom-left', 50],
        ['bottom-right', 50],
      ]),
    )
  })

  it('takes the nearest Space above, and only those sharing part of its column', () => {
    const headroom = resolveSpaceCaptionHeadroom([
      space('far-above', rect(0, -2000)),
      space('near-above', rect(400, -400, 800, 300)),
      space('beside-above', rect(-900, -60, 900, 40)),
      space('target', rect(0, 0)),
    ])
    // near-above ends at y = -100; beside-above ends exactly where target begins (x = 0).
    expect(headroom.get('target')).toBe(100)
  })

  it('keeps a child Space caption inside its parent', () => {
    const headroom = resolveSpaceCaptionHeadroom([
      space('parent', rect(0, 0, 2000, 1600)),
      space('child-top', rect(100, 300, 800, 400)),
      space('child-below', rect(100, 760, 800, 400)),
    ])
    expect(headroom.get('child-top')).toBe(300)
    expect(headroom.get('child-below')).toBe(60)
    expect(headroom.has('parent')).toBe(false)
  })
})
