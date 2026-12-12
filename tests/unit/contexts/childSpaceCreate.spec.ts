// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { createChildSpace } from '../../../src/contexts/space/application/createChildSpace'
import {
  assertChildSpaceRoom,
  planChildSpaceCreate,
} from '../../../src/contexts/workspace/application/nodeControl/childSpaceCreate'
import type { NodeControlWorkspace } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { moveFixture, note } from './nodeControlMove.helpers'

/**
 * Root Space "Research" (1100,0,800,600) holds "Questions" (1182,100) and, 38 to its right,
 * "Ideas" (1520,100); both 300x200. Root Space "Main" sits 4 to the right of Research.
 */
function lab() {
  const w = moveFixture().workspace()
  w.nodes = [
    { ...note('questions', 1182, 100), title: 'Questions' },
    { ...note('ideas', 1520, 100), title: 'Ideas' },
  ]
  w.spaces = [
    {
      ...w.spaces[0],
      id: 'research',
      name: 'Research',
      nodeIds: ['questions', 'ideas'],
      rect: { x: 1100, y: 0, width: 800, height: 600 },
    },
    {
      ...w.spaces[0],
      id: 'main',
      name: 'Main',
      nodeIds: [],
      rect: { x: 1904, y: 0, width: 400, height: 400 },
    },
  ]
  return w
}

const plan = (w: NodeControlWorkspace, nodeIds = ['questions']) => {
  const result = planChildSpaceCreate({
    workspace: w,
    input: { parentSpaceId: 'research', name: 'Later', initialNodeIds: nodeIds },
    createId: () => 'later',
    defaultName: count => `Space ${count}`,
  })
  if (!('workspace' in result)) {
    throw new Error(`createChildSpace failed: ${result.code}`)
  }
  return result
}

const rectOf = (node: NodeControlWorkspace['nodes'][number]) => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

/** Every node the child does not own lies outside its rectangle. */
function expectNoForeignNodeInside(w: NodeControlWorkspace, childId: string) {
  const child = w.spaces.find(space => space.id === childId)!
  for (const node of w.nodes.filter(candidate => !child.nodeIds.includes(candidate.id))) {
    expect(rectsOverlap(child.rect!, rectOf(node)), node.id).toBe(false)
  }
}

describe('space create --in never draws the child over a non-member', () => {
  it('pushes the neighbour aside inside the parent, grows the parent and pushes what that reaches', () => {
    const w = lab()
    // The recipe alone draws the child (1164..1584) over Ideas (1520..1820): the defect.
    const recipe = createChildSpace({
      spaces: w.spaces,
      workspacePath: w.path,
      nodeFrames: w.nodes.map(node => ({ id: node.id, ...rectOf(node) })),
      input: { parentSpaceId: 'research', initialNodeIds: ['questions'] },
      createId: () => 'later',
      defaultName: count => `Space ${count}`,
    })
    expect(recipe.ok && rectsOverlap(recipe.childSpace.rect!, rectOf(w.nodes[1]))).toBe(true)

    const result = plan(w)
    const after = result.workspace
    expectNoForeignNodeInside(after, 'later')
    expect(result.created.childSpace.rect).toEqual(
      after.spaces.find(space => space.id === 'later')!.rect,
    )
    const ideas = after.nodes.find(node => node.id === 'ideas')!
    expect(ideas.position).toEqual({ x: 1584, y: 100 })
    const research = after.spaces.find(space => space.id === 'research')!.rect!
    const main = after.spaces.find(space => space.id === 'main')!.rect!
    // Research keeps its padding around Ideas; Main is pushed clear of the grown Research.
    expect(research.x + research.width).toBe(1584 + 300 + 24)
    expect(rectsOverlap(research, main)).toBe(false)
    expect(result.pushed.map(row => [row.kind, row.id, row.from, row.to])).toEqual([
      ['space', 'main', { x: 1904, y: 0 }, { x: main.x, y: 0 }],
      ['node', 'ideas', { x: 1520, y: 100 }, { x: 1584, y: 100 }],
    ])
    expect(result.grown).toEqual([
      {
        id: 'research',
        name: 'Research',
        from: { x: 1100, y: 0, width: 800, height: 600 },
        to: research,
      },
    ])
    expect(after.spaces.find(space => space.id === 'research')!.nodeIds).toEqual(['ideas'])
  })

  it('pushes a sibling child Space as a whole, with its members', () => {
    const w = lab()
    w.nodes[1].position = { x: 1560, y: 110 }
    w.spaces[0].nodeIds = ['questions']
    w.spaces.push({
      ...w.spaces[0],
      id: 'old',
      name: 'Old',
      parentSpaceId: 'research',
      nodeIds: ['ideas'],
      rect: { x: 1540, y: 90, width: 340, height: 240 },
    })
    const result = plan(w)
    const old = result.workspace.spaces.find(space => space.id === 'old')!.rect!
    const later = result.workspace.spaces.find(space => space.id === 'later')!.rect!
    expect(rectsOverlap(old, later)).toBe(false)
    expect(old.x).toBe(later.x + later.width)
    expect(result.workspace.nodes.find(node => node.id === 'ideas')!.position.x).toBe(
      1560 + old.x - 1540,
    )
    expect(result.pushed.map(row => row.id)).toEqual(expect.arrayContaining(['old']))
    expect(result.pushed.map(row => row.id)).not.toContain('ideas')
  })

  it('keeps the recipe result exactly when nothing is in the way (the flat case)', () => {
    const w = lab()
    w.nodes[1].position = { x: 1520, y: 390 }
    const recipe = createChildSpace({
      spaces: w.spaces,
      workspacePath: w.path,
      nodeFrames: w.nodes.map(node => ({ id: node.id, ...rectOf(node) })),
      input: { parentSpaceId: 'research', name: 'Later', initialNodeIds: ['questions'] },
      createId: () => 'later',
      defaultName: count => `Space ${count}`,
    })
    const result = plan(w)
    expect(recipe.ok && result.workspace.spaces).toEqual(recipe.ok && recipe.nextSpaces)
    expect(result.workspace.nodes).toBe(w.nodes)
    expect(result.pushed).toEqual([])
    expect(result.grown).toEqual([])
  })

  it('the runtime guard refuses a plan that still covers a non-member, whatever produced it', () => {
    const before = lab()
    const after = structuredClone(before)
    after.spaces[0].nodeIds = ['ideas']
    after.spaces.push({
      ...after.spaces[0],
      id: 'later',
      name: 'Later',
      parentSpaceId: 'research',
      nodeIds: ['questions'],
      rect: { x: 1164, y: 82, width: 420, height: 300 },
    })
    let error: unknown
    try {
      assertChildSpaceRoom(before, after, 'later')
    } catch (caught) {
      error = caught
    }
    expect(error).toMatchObject({
      code: 'layout.would_overlap',
      details: { reason: 'space_no_room', spaceId: 'research', nodeIds: ['ideas'] },
    })
    expect((error as { debugMessage: string }).debugMessage).toBe(
      'There is no room for Space "Later" inside "Research" without drawing it over node "Ideas", which is not its member. Nothing was changed.',
    )
  })
})
