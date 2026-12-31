// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { planSpaceGroup } from '../../../src/contexts/workspace/application/nodeControl/spaceCreateGroup'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { fixture } from './nodeControlNear.helpers'
import {
  boxNote,
  comparablePushed,
  fullGrid,
  gridSpace,
  oracleExpectedPushed,
} from './nodePlacementPushAway.helpers'

/** A 2×3 grid of full Spaces; the new Space is drawn small in the gap right of the grid. */
function tightGrid() {
  const f = fixture()
  const state = f.state()
  const w = state.workspaces[0]
  const template = w.spaces[0]
  const grid = fullGrid(template, 2, 3)
  w.nodes = [
    ...grid.nodes,
    // Loose notes hugging the new Space's spot: its growth must push them.
    boxNote('loose-right', { x: 2172 + 160, y: 0, width: 240, height: 160 }),
    boxNote('loose-below', { x: 1872, y: 184, width: 240, height: 160 }),
  ]
  w.spaces = grid.spaces
  const space = gridSpace(template, 'group', { x: 1872, y: 0, width: 300, height: 160 }, [])
  return { state, workspace: structuredClone(w) as NodeControlWorkspace, space }
}

describe('space create --move reports exactly what moved', () => {
  it('pushed equals the before/after position diff of everything but the new Space and the moved nodes', () => {
    const { state, workspace, space } = tightGrid()
    const plan = planSpaceGroup({
      state,
      workspace,
      space,
      nodeIds: ['r0c2-note', 'r1c1-note'],
      rootDirectory: null,
    })
    const after = plan.state.workspaces[0]
    const expected = oracleExpectedPushed(
      workspace,
      after,
      new Set(['group']),
      new Set(['r0c2-note', 'r1c1-note']),
    )
    expect(expected.length).toBeGreaterThan(0)
    expect(comparablePushed(plan.pushed)).toEqual(expected)
  })
})
