// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { createAppError } from '../../../src/shared/errors/appError'
import { arrangeWorkspaceInSpace } from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.inSpace'
import {
  MAX_GRID_CELLS,
  resolveDenseGridAutoPlacement,
} from '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.gridPacking'

// The in-Space grid refuses, whatever the packing it was asked for: what the refusal says is
// under test here, not which canvas reaches the bound.
vi.mock(
  '../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.gridPacking',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/domain/workspaceArrange/workspaceArrange.gridPacking')
      >()
    return {
      ...actual,
      resolveBestDenseGridPacking: () => {
        throw createAppError('common.invalid_input', {
          debugMessage: 'stub',
          details: { reason: 'arrange_too_large', cells: 5_000_000, limit: actual.MAX_GRID_CELLS },
        })
      },
    }
  },
)

describe('the arrange_too_large refusal states a bound and names the Space', () => {
  it('the grid says "could need up to": the count is a worst case', () => {
    expect(() =>
      resolveDenseGridAutoPlacement({
        items: [{ id: 'a', colSpan: 2, rowSpan: 2 }],
        columnCount: 3e7,
      }),
    ).toThrow(
      expect.objectContaining({
        debugMessage: `The canvas is too large to arrange: its grid could need up to 60000000 cells, more than the limit of ${MAX_GRID_CELLS}. Nothing was changed.`,
      }),
    )
  })

  it('a count that is not finite is not printed as a number', () => {
    let error: unknown
    try {
      resolveDenseGridAutoPlacement({
        items: [{ id: 'a', colSpan: 1, rowSpan: Number.POSITIVE_INFINITY }],
        columnCount: 3,
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      debugMessage: `The canvas is too large to arrange: its grid has no finite size, and the limit is ${MAX_GRID_CELLS} cells. Nothing was changed.`,
      details: { reason: 'arrange_too_large', limit: MAX_GRID_CELLS },
    })
    expect((error as { details: object }).details).not.toHaveProperty('cells')
  })

  it('an arrange inside a Space names that Space, not the canvas', () => {
    const nodes = Array.from({ length: 3 }, (_, index) => ({
      id: `n${index}`,
      position: { x: 100 + index * 400, y: 100 },
      data: { kind: 'note' as const, width: 300, height: 200 },
    }))
    const spaces = [
      {
        id: 'review',
        name: 'Review',
        rect: { x: 0, y: 0, width: 2000, height: 1000 },
        nodeIds: nodes.map(node => node.id),
        parentSpaceId: null,
      },
    ]
    let error: unknown
    try {
      arrangeWorkspaceInSpace({
        spaceId: 'review',
        nodes,
        spaces,
        viewport: { width: 1440, height: 900 },
      })
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'arrange_too_large', cells: 5_000_000, spaceId: 'review' },
      debugMessage: `Space "Review" is too large to arrange: its grid could need up to 5000000 cells, more than the limit of ${MAX_GRID_CELLS}. Nothing was changed.`,
    })
  })
})
