// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceBootstrapMutationOwner } from '../../../src/contexts/workspace/application/workspaceBootstrapMutationOwner'
import {
  createSpace,
  type WorkspaceBootstrapPorts,
} from '../../../src/contexts/workspace/application/workspaceBootstrap'
import type {
  NodeControlAppState,
  NodeControlNode,
  NodeControlSpace,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { MountDto } from '../../../src/shared/contracts/dto'
import type { CreateSpaceInput } from '../../../src/shared/contracts/dto/workspaceBootstrap'
import {
  boxNote,
  comparablePushed,
  oracleExpectedPushed,
  oracleNewViolations,
} from './nodePlacementPushAway.helpers'

type Rect = { x: number; y: number; width: number; height: number }
const GAP = 24

function space(id: string, rect: Rect | null, nodeIds: string[] = [], parentSpaceId?: string) {
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    directoryPath: '/repo',
    targetMountId: 'mount',
    labelColor: null,
    nodeIds,
    rect,
    ...(parentSpaceId ? { parentSpaceId } : {}),
  } as unknown as NodeControlSpace
}

/** Project "p" with the given canvas; a second project "q" holds a Space "Elsewhere". */
function fixture(nodes: NodeControlNode[], spaces: NodeControlSpace[]) {
  let revision = 1
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'p',
    settings: {},
    workspaces: [
      { id: 'p', name: 'Project', path: '/repo', nodes, spaces },
      {
        id: 'q',
        name: 'Other',
        path: '/other',
        nodes: [boxNote('far', { x: 0, y: 0, width: 300, height: 200 })],
        spaces: [space('elsewhere', { x: 0, y: 0, width: 800, height: 600 })],
      },
    ],
  } as unknown as NodeControlAppState
  const writeAppState = vi.fn<WorkspaceBootstrapPorts['store']['writeAppState']>(
    async (next, options) => {
      expect(options?.expectedRevision).toBe(revision)
      state = structuredClone(next)
      return { ok: true, level: 'full', bytes: 1, revision: ++revision }
    },
  )
  const ports: WorkspaceBootstrapPorts = {
    mutationOwner: new WorkspaceBootstrapMutationOwner(),
    validateSpaceDirectory: async (mount, directoryPath) => directoryPath ?? mount.rootPath,
    store: {
      readAppState: async () => structuredClone(state),
      readAppStateRevision: async () => revision,
      writeAppState,
    },
    createId: () => 'triage',
    validateDirectory: async path => path,
    approveRoot: vi.fn(),
    listMounts: async () => [{ mountId: 'mount', rootPath: '/repo' } as MountDto],
    createMount: vi.fn(),
  }
  const before = structuredClone(state.workspaces[0]) as NodeControlWorkspace
  const create = (input: Partial<CreateSpaceInput>) =>
    createSpace(ports, { projectId: 'p', name: 'Triage', ...input })
  const workspace = () => state.workspaces[0] as NodeControlWorkspace
  return { create, before, workspace, writeAppState, revision: () => revision }
}

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const rectOf = (node: NodeControlNode): Rect => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

/** Invariant 2, from the stored state only: the new Space overlaps no sibling and covers no non-member. */
function expectClear(workspace: NodeControlWorkspace, spaceId: string) {
  const created = workspace.spaces.find(item => item.id === spaceId)!
  const rect = created.rect!
  for (const other of workspace.spaces) {
    if (other.id !== spaceId && (other.parentSpaceId ?? null) === (created.parentSpaceId ?? null)) {
      expect(other.rect && overlap(rect, other.rect), `overlaps ${other.id}`).toBeFalsy()
    }
  }
  for (const node of workspace.nodes) {
    if (!created.nodeIds.includes(node.id)) {
      expect(overlap(rect, rectOf(node)), `covers ${node.id}`).toBe(false)
    }
  }
}

const REVIEW: Rect = { x: 0, y: 0, width: 800, height: 600 }

describe('space create near an anchor', () => {
  it('places the new Space to the right of the anchor Space at the standard gap', async () => {
    const f = fixture([], [space('review', REVIEW)])
    const result = await f.create({ near: { kind: 'space', spaceId: 'review' } })
    const created = f.workspace().spaces.find(item => item.id === 'triage')!
    expect(created.rect).toMatchObject({ x: 800 + GAP, y: 0 })
    expect(result.placement).toEqual({
      near: { id: 'review', kind: 'space', name: 'Review' },
      side: 'right',
    })
    expect(result.pushed).toEqual([])
    expectClear(f.workspace(), 'triage')
  })

  it('takes the sides in order right, below, left, above', async () => {
    const blocker = (id: string, rect: Rect) => space(id, rect)
    const right = blocker('right', { x: 824, y: 0, width: 800, height: 600 })
    const below = blocker('below', { x: 0, y: 624, width: 800, height: 600 })
    const left = blocker('left', { x: -1624, y: 0, width: 1600, height: 600 })
    const cases: Array<[NodeControlSpace[], string, Partial<Rect>]> = [
      [[right], 'below', { x: 0, y: 600 + GAP }],
      [[right, below], 'left', { y: 0 }],
      [[right, below, left], 'above', { x: 0 }],
    ]
    for (const [blockers, side, at] of cases) {
      const f = fixture([], [space('review', REVIEW), ...blockers])
      const result = await f.create({ near: { kind: 'space', spaceId: 'review' } })
      const rect = f.workspace().spaces.find(item => item.id === 'triage')!.rect!
      expect(result.placement?.side).toBe(side)
      expect(rect).toMatchObject(at)
      if (side === 'left') {
        expect(rect.x + rect.width).toBe(-GAP)
      }
      if (side === 'above') {
        expect(rect.y + rect.height).toBe(-GAP)
      }
      expect(result.pushed).toEqual([])
      expectClear(f.workspace(), 'triage')
    }
  })

  it('treats a loose node beside the anchor as an obstacle', async () => {
    const f = fixture(
      [boxNote('loose', { x: 900, y: 100, width: 300, height: 200 })],
      [space('review', REVIEW)],
    )
    const result = await f.create({ near: { kind: 'space', spaceId: 'review' } })
    expect(result.placement?.side).toBe('below')
    expectClear(f.workspace(), 'triage')
  })

  /** Review boxed in on all four sides by full Spaces. */
  function boxedIn(extraNodes: NodeControlNode[] = []) {
    const ring = [
      space('east', { x: 830, y: -2000, width: 1000, height: 4600 }),
      space('south', { x: -2000, y: 630, width: 2830, height: 1000 }),
      space('west', { x: -2000, y: -2000, width: 1970, height: 2630 }),
      space('north', { x: -30, y: -2000, width: 860, height: 1970 }),
    ]
    return fixture(extraNodes, [space('review', REVIEW), ...ring])
  }

  it('without --move, takes the nearest free slot when every side is taken and pushes nothing', async () => {
    const f = boxedIn()
    const result = await f.create({ near: { kind: 'space', spaceId: 'review' } })
    expect(result.placement).toMatchObject({ side: 'nearest' })
    expect(result.pushed).toEqual([])
    expect(f.workspace().spaces.filter(item => item.id !== 'triage')).toEqual(f.before.spaces)
    expectClear(f.workspace(), 'triage')
  })

  it('with --move, makes room beside the anchor with the push-away planner and reports exactly what moved', async () => {
    const note = boxNote('note', { x: 5000, y: 5000, width: 300, height: 200 })
    const f = boxedIn([note])
    const result = await f.create({ near: { kind: 'space', spaceId: 'review' }, nodeIds: ['note'] })
    const after = f.workspace()
    const created = after.spaces.find(item => item.id === 'triage')!
    expect(result.placement?.side).toBe('right')
    expect(created.rect).toMatchObject({ x: 800 + GAP, y: 0 })
    expect(created.nodeIds).toEqual(['note'])
    expect(result.movedNodeIds).toEqual(['note'])
    expect(result.wrappedNodeIds).toEqual([])
    const moved = after.nodes.find(node => node.id === 'note')!
    expect(overlap(rectOf(moved), created.rect!)).toBe(true)
    expect(result.pushed.map(item => item.id)).toContain('east')
    // Invariant 3: pushed equals the before/after diff of the stored state.
    expect(comparablePushed(result.pushed)).toEqual(
      oracleExpectedPushed(f.before, after, new Set(['triage']), new Set(['note'])),
    )
    expect(oracleNewViolations(f.before, after, new Set(['note']))).toEqual([])
    expectClear(after, 'triage')
  })

  it('moves root-canvas --move nodes into the new Space beside the anchor instead of wrapping them', async () => {
    const f = fixture(
      [
        boxNote('a', { x: 0, y: 2000, width: 300, height: 200 }),
        boxNote('b', { x: 400, y: 2100, width: 300, height: 200 }),
        boxNote('c', { x: 40, y: 40, width: 300, height: 200 }),
      ],
      [space('review', REVIEW, ['c'])],
    )
    const result = await f.create({
      near: { kind: 'space', spaceId: 'review' },
      nodeIds: ['a', 'b', 'c'],
    })
    const after = f.workspace()
    const created = after.spaces.find(item => item.id === 'triage')!
    expect(result.placement?.side).toBe('right')
    expect(created.rect!.x).toBe(800 + GAP)
    expect(created.nodeIds.toSorted()).toEqual(['a', 'b', 'c'])
    expect(after.spaces.find(item => item.id === 'review')!.nodeIds).toEqual([])
    expect(result.wrappedNodeIds).toEqual([])
    expect(result.movedNodeIds.toSorted()).toEqual(['a', 'b', 'c'])
    expect(oracleNewViolations(f.before, after, new Set(['a', 'b', 'c']))).toEqual([])
    expectClear(after, 'triage')
  })

  it('places beside a root-canvas node anchor', async () => {
    const f = fixture([boxNote('progress', { x: 100, y: 100, width: 300, height: 200 })], [])
    const result = await f.create({ near: { kind: 'node', nodeId: 'progress' } })
    expect(result.placement).toEqual({
      near: { id: 'progress', kind: 'node', name: 'progress' },
      side: 'right',
    })
    expect(f.workspace().spaces[0].rect).toMatchObject({ x: 400 + GAP, y: 100 })
    expectClear(f.workspace(), 'triage')
  })

  it('places beside a Space without a stored rectangle, using the bounds it shows', async () => {
    const member = boxNote('member', { x: 0, y: 0, width: 300, height: 200 })
    const f = fixture([member], [space('review', null, ['member'])])
    const result = await f.create({ near: { kind: 'space', spaceId: 'review' } })
    const rect = f.workspace().spaces.find(item => item.id === 'triage')!.rect!
    expect(result.placement?.side).toBe('right')
    // Shown bounds: the members' box plus the canvas padding.
    expect(rect.x).toBeGreaterThanOrEqual(300 + GAP)
    expect(overlap(rect, rectOf(member))).toBe(false)
    expectClear(f.workspace(), 'triage')
  })

  it('a dry run reports the same placement and pushed as the real run and writes nothing', async () => {
    const note = boxNote('note', { x: 5000, y: 5000, width: 300, height: 200 })
    const input = { near: { kind: 'space' as const, spaceId: 'review' }, nodeIds: ['note'] }
    const dry = await boxedIn([note]).create({ ...input, dryRun: true })
    const f = boxedIn([note])
    expect(f.writeAppState).not.toHaveBeenCalled()
    const real = await f.create(input)
    expect(dry.placement).toEqual(real.placement)
    expect(dry.pushed).toEqual(real.pushed)
    expect(dry.space.rect).toEqual(real.space.rect)
  })

  describe('refusals change nothing', () => {
    const refused = async (
      f: ReturnType<typeof fixture>,
      input: Partial<CreateSpaceInput>,
      expected: Record<string, unknown>,
    ) => {
      const revision = f.revision()
      await expect(f.create(input)).rejects.toMatchObject(expected)
      expect(f.writeAppState).not.toHaveBeenCalled()
      expect(f.revision()).toBe(revision)
    }

    it('refuses a node inside a Space as the anchor of a top-level Space', async () => {
      const f = fixture(
        [boxNote('inner', { x: 40, y: 40, width: 300, height: 200 })],
        [space('review', REVIEW, ['inner'])],
      )
      await refused(
        f,
        { near: { kind: 'node', nodeId: 'inner' } },
        {
          code: 'common.invalid_input',
          details: { reason: 'near_wrong_level' },
        },
      )
      await expect(f.create({ near: { kind: 'node', nodeId: 'inner' } })).rejects.toMatchObject({
        debugMessage: expect.stringMatching(
          /inside Space "Review".*top level.*Nothing was changed\.$/,
        ),
      })
    })

    it('refuses a child Space as the anchor of a top-level Space', async () => {
      const f = fixture(
        [],
        [
          space('review', REVIEW),
          space('drafts', { x: 20, y: 20, width: 400, height: 300 }, [], 'review'),
        ],
      )
      await refused(
        f,
        { near: { kind: 'space', spaceId: 'drafts' } },
        {
          code: 'common.invalid_input',
          details: { reason: 'near_wrong_level' },
        },
      )
    })

    it('refuses an anchor in another project', async () => {
      const f = fixture([], [space('review', REVIEW)])
      await refused(
        f,
        { near: { kind: 'space', spaceId: 'elsewhere' } },
        {
          code: 'common.invalid_input',
          details: { reason: 'near_wrong_level' },
        },
      )
      await expect(
        f.create({ near: { kind: 'space', spaceId: 'elsewhere' } }),
      ).rejects.toMatchObject({
        debugMessage: expect.stringMatching(/project "Other".*project "Project"/),
      })
    })

    it('refuses an unknown anchor', async () => {
      const f = fixture([], [space('review', REVIEW)])
      await refused(f, { near: { kind: 'space', spaceId: 'missing' } }, { code: 'space.not_found' })
      await refused(f, { near: { kind: 'node', nodeId: 'missing' } }, { code: 'node.not_found' })
    })

    it('refuses an anchor that is one of the --move nodes', async () => {
      const f = fixture([boxNote('a', { x: 0, y: 0, width: 300, height: 200 })], [])
      await refused(
        f,
        { near: { kind: 'node', nodeId: 'a' }, nodeIds: ['a'] },
        {
          code: 'common.invalid_input',
        },
      )
    })
  })
})
