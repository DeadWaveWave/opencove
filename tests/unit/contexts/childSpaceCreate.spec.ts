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
import { crowdedPeers } from './spacePeerGap.helpers'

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
    // Pushed peers keep the placement gap (SPACE_NEAR_GAP) from what pushed them.
    expect(ideas.position).toEqual({ x: 1584 + 24, y: 100 })
    const research = after.spaces.find(space => space.id === 'research')!.rect!
    const main = after.spaces.find(space => space.id === 'main')!.rect!
    // Research keeps its padding around Ideas; Main is pushed clear of the grown Research.
    expect(research.x + research.width).toBe(1608 + 300 + 24)
    expect(rectsOverlap(research, main)).toBe(false)
    // A root Space pushed by the parent's growth keeps the gap: a later grow never reads 0 away.
    expect(main.x - (research.x + research.width)).toBeGreaterThanOrEqual(24)
    expect(result.pushed.map(row => [row.kind, row.id, row.from, row.to])).toEqual([
      ['space', 'main', { x: 1904, y: 0 }, { x: main.x, y: 0 }],
      ['node', 'ideas', { x: 1520, y: 100 }, { x: 1608, y: 100 }],
    ])
    expect(result.ancestorsGrown).toEqual([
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
    expect(old.x).toBe(later.x + later.width + 24)
    expect(result.workspace.nodes.find(node => node.id === 'ideas')!.position.x).toBe(
      1560 + old.x - 1540,
    )
    expect(result.pushed.map(row => row.id)).toEqual(expect.arrayContaining(['old']))
    expect(result.pushed.map(row => row.id)).not.toContain('ideas')
  })

  it('keeps the recipe result exactly when nothing is in the way (the flat case)', () => {
    const w = lab()
    // Ideas 28 below where the child goes (more than the 24 gap): nothing is in the way.
    w.nodes[1].position = { x: 1520, y: 410 }
    w.nodes[1].height = 180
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
    expect(result.ancestorsGrown).toEqual([])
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

/**
 * Review round 8, Worker 1. Root Space "Main" holds child Space "Kid" (around "Progress") and
 * "Side" 30 to Kid's right, with loose notes 30 from Kid on its left ("Lead"), above ("Shell") and
 * below ("Build"). Creating "Grand" in Kid grows Kid on every side.
 */
function nestedLab() {
  const w = moveFixture().workspace()
  w.nodes = [
    { ...note('progress', 424, 324), title: 'Progress' },
    { ...note('lead', 70, 300), title: 'Lead' },
    { ...note('shell', 400, 70), title: 'Shell' },
    { ...note('build', 400, 578), title: 'Build' },
    { ...note('fix', 602, 324), title: 'Fix login' },
  ]
  w.spaces = [
    {
      ...w.spaces[0],
      id: 'main',
      name: 'Main',
      nodeIds: ['lead', 'shell', 'build'],
      rect: { x: 0, y: 0, width: 2000, height: 1400 },
    },
    {
      ...w.spaces[0],
      id: 'kid',
      name: 'Kid',
      parentSpaceId: 'main',
      nodeIds: ['progress'],
      rect: { x: 400, y: 300, width: 348, height: 248 },
    },
    {
      ...w.spaces[0],
      id: 'side',
      name: 'Side',
      parentSpaceId: 'main',
      nodeIds: ['fix'],
      rect: { x: 778, y: 300, width: 348, height: 248 },
    },
  ]
  return w
}

describe('a Space that space create --in grows keeps the gap from its peers (review W1)', () => {
  it('Grand in Kid: Kid grows and pushes Lead, Shell, Build and Side to 24 away, not flush', () => {
    const before = nestedLab()
    const result = planChildSpaceCreate({
      workspace: before,
      input: { parentSpaceId: 'kid', name: 'Grand', initialNodeIds: ['progress'] },
      createId: () => 'grand',
      defaultName: count => `Space ${count}`,
    })
    if (!('workspace' in result)) {
      throw new Error(result.code)
    }
    const grown = result.ancestorsGrown.map(row => row.id)
    expect(grown).toContain('kid')
    expect(crowdedPeers(before, result.workspace, ['grand', ...grown])).toEqual([])
    expect(result.pushed.map(row => row.id).sort()).toEqual(
      expect.arrayContaining(['build', 'lead', 'shell', 'side']),
    )
  })
})

describe('space create --in keeps the gap at every level it grows (seeded property)', () => {
  it('a new child and every ancestor it grows end at least 24 from their peers, or no closer', () => {
    let seed = 7
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const between = (low: number, high: number) => Math.round(low + random() * (high - low))
    type Rect = { x: number; y: number; width: number; height: number }
    let grewRounds = 0
    let pushedRounds = 0
    let refused = 0
    for (let round = 0; round < 300; round += 1) {
      const w = moveFixture().workspace()
      const base = w.spaces[0]
      const main: Rect = { x: 0, y: 0, width: 1400, height: 1000 }
      const kid: Rect = { x: 400, y: 300, width: 348, height: 248 }
      const taken: Rect[] = [kid]
      const nodes = [{ ...note('p', 424, 324), title: 'P' }]
      const spaces = [
        { ...base, id: 'main', name: 'Main', nodeIds: [] as string[], rect: main },
        { ...base, id: 'kid', name: 'Kid', parentSpaceId: 'main', nodeIds: ['p'], rect: kid },
      ]
      // Peers inside Main around Kid (some only a few units away), and peers around Main.
      const inMainCount = between(2, 6)
      for (let index = 0; index < inMainCount; index += 1) {
        const rect = {
          x: between(24, main.width - 24 - 300),
          y: between(24, main.height - 24 - 200),
          width: 300,
          height: 200,
        }
        if (taken.some(other => rectsOverlap(other, rect))) {
          continue
        }
        taken.push(rect)
        if (random() < 0.5) {
          nodes.push({ ...note(`m${index}`, rect.x, rect.y), title: `M${index}` })
          spaces[0].nodeIds.push(`m${index}`)
        } else {
          spaces.push({
            ...base,
            id: `sm${index}`,
            name: `SM${index}`,
            parentSpaceId: 'main',
            nodeIds: [],
            rect,
          })
        }
      }
      const rootCount = between(1, 4)
      const rootTaken: Rect[] = [main]
      for (let index = 0; index < rootCount; index += 1) {
        const rect = {
          x: between(-700, 1800),
          y: between(-500, 1400),
          width: between(150, 500),
          height: between(120, 400),
        }
        if (rootTaken.some(other => rectsOverlap(other, rect))) {
          continue
        }
        rootTaken.push(rect)
        spaces.push({ ...base, id: `r${index}`, name: `R${index}`, nodeIds: [], rect })
      }
      w.nodes = nodes
      w.spaces = spaces
      const loose = spaces[0].nodeIds
      const inKid = round % 2 === 0 || loose.length === 0
      const before = structuredClone(w)
      let result: ReturnType<typeof planChildSpaceCreate>
      try {
        result = planChildSpaceCreate({
          workspace: w,
          input: inKid
            ? { parentSpaceId: 'kid', name: 'Grand', initialNodeIds: ['p'] }
            : { parentSpaceId: 'main', name: 'Grand', initialNodeIds: [loose[0]] },
          createId: () => 'grand',
          defaultName: count => `Space ${count}`,
        })
      } catch (error) {
        expect(error, `round ${round}`).toMatchObject({ details: { reason: 'space_no_room' } })
        refused += 1
        continue
      }
      if (!('workspace' in result)) {
        throw new Error(`round ${round}: ${result.code}`)
      }
      const grown = result.ancestorsGrown.map(row => row.id)
      grewRounds += grown.length > 0 ? 1 : 0
      pushedRounds += result.pushed.length > 0 ? 1 : 0
      expect(crowdedPeers(before, result.workspace, ['grand', ...grown]), `round ${round}`).toEqual(
        [],
      )
    }
    expect(grewRounds).toBeGreaterThan(100)
    expect(pushedRounds).toBeGreaterThan(50)
    expect(refused).toBe(0)
  })
})
