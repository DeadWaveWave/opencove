// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceBootstrapMutationOwner } from '../../../src/contexts/workspace/application/workspaceBootstrapMutationOwner'
import {
  createSpace,
  type WorkspaceBootstrapPorts,
} from '../../../src/contexts/workspace/application/workspaceBootstrap'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { computeSpaceRectFromNodes } from '../../../src/contexts/workspace/domain/workspaceSpaceLayout'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { MountDto } from '../../../src/shared/contracts/dto'
import { concurrentNote } from './nodeControlNear.helpers'

const note = (id: string, x: number, y: number) => ({
  ...concurrentNote(id),
  position: { x, y },
  width: 300,
  height: 200,
})

/** Root nodes A and B, a Space "Review" holding C, and a free canvas to the right. */
function fixture() {
  let revision = 1
  let state: NodeControlAppState = {
    formatVersion: 1,
    activeWorkspaceId: 'p',
    settings: {},
    workspaces: [
      {
        id: 'p',
        name: 'Project',
        path: '/repo',
        nodes: [note('a', 0, 0), note('b', 400, 100), note('c', 2040, 40)],
        spaces: [
          {
            id: 'review',
            name: 'Review',
            directoryPath: '/repo',
            targetMountId: 'mount',
            labelColor: null,
            nodeIds: ['c'],
            rect: { x: 2000, y: 0, width: 800, height: 600 },
          },
        ],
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
    createId: () => 'group',
    validateDirectory: async path => path,
    approveRoot: vi.fn(),
    listMounts: async () => [{ mountId: 'mount', rootPath: '/repo' } as MountDto],
    createMount: vi.fn(),
  }
  const create = (input: Partial<Parameters<typeof createSpace>[1]>) =>
    createSpace(ports, { projectId: 'p', name: 'Group', ...input })
  const workspace = () => state.workspaces[0]
  return { create, workspace, writeAppState, revision: () => revision }
}

const frameOf = (node: { position: { x: number; y: number }; width: number; height: number }) => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

describe('space.create with nodeIds on the root canvas', () => {
  it('wraps root-canvas nodes where they are, as the GUI does', async () => {
    const f = fixture(),
      before = structuredClone(f.workspace())
    const result = await f.create({ nodeIds: ['a', 'b'] })
    const space = f.workspace().spaces.find(candidate => candidate.id === 'group')!
    expect(space.nodeIds).toEqual(['a', 'b'])
    // The GUI's "Create Space" rectangle: bounding box plus padding, at least the minimum size.
    expect(space.rect).toEqual(computeSpaceRectFromNodes(before.nodes.slice(0, 2).map(frameOf)))
    expect(space.rect).toMatchObject({ x: -24, y: -24 })
    expect(f.workspace().nodes.map(node => node.position)).toEqual(
      before.nodes.map(node => node.position),
    )
    expect(result).toMatchObject({
      spaceId: 'group',
      wrappedNodeIds: ['a', 'b'],
      movedNodeIds: [],
      warnings: [],
      dryRun: false,
    })
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
  })

  it('moves nodes from other Spaces in, and says which', async () => {
    const f = fixture()
    const result = await f.create({ nodeIds: ['a', 'c'] })
    const w = f.workspace()
    const space = w.spaces.find(candidate => candidate.id === 'group')!
    expect(result).toMatchObject({ wrappedNodeIds: ['a'], movedNodeIds: ['c'] })
    expect(space.nodeIds.toSorted()).toEqual(['a', 'c'])
    expect(w.spaces[0].nodeIds).toEqual([])
    expect(isRectInsideRect(frameOf(w.nodes.find(node => node.id === 'c')!), space.rect!)).toBe(
      true,
    )
    expect(w.nodes.find(node => node.id === 'a')!.position).toEqual({ x: 0, y: 0 })
  })

  // #981: the project's path is an allocated metadata directory. No window ever ran there.
  it('records the default location for a terminal that recorded no directory', async () => {
    const f = fixture()
    f.workspace().path = '/data/projects/p'
    Object.assign(f.workspace().nodes[0], { kind: 'terminal', task: null })
    await f.create({ nodeIds: ['a'], directoryPath: '/repo/review' })
    expect(f.workspace().nodes[0]).toMatchObject({
      executionDirectory: '/repo',
      expectedDirectory: '/repo/review',
    })
  })

  it('pushes a sibling Space the wrap would cover out of the way, members with it', async () => {
    const f = fixture()
    f.workspace().nodes.push(note('d', 1900, 300))
    const result = await f.create({ nodeIds: ['b', 'd'] })
    const w = f.workspace()
    const space = w.spaces.find(candidate => candidate.id === 'group')!
    const review = w.spaces.find(candidate => candidate.id === 'review')!
    expect(review.rect!.x).toBe(space.rect!.x + space.rect!.width)
    const dx = review.rect!.x - 2000
    expect(w.nodes.find(node => node.id === 'c')!.position).toEqual({ x: 2040 + dx, y: 40 })
    expect(result.warnings).toEqual([])
    expect(result.pushed).toEqual([
      {
        id: 'review',
        kind: 'space',
        title: 'Review',
        from: { x: 2000, y: 0 },
        to: { x: 2000 + dx, y: 0 },
      },
    ])
  })

  it('pushes a Space as a subtree: its child Spaces and their members travel with it', async () => {
    const f = fixture()
    const w0 = f.workspace()
    // Root Space P holds member n1 and child Space C (with member c1); loose N sits next to P.
    w0.nodes = [
      { ...note('n1', 20, 40), width: 200 },
      { ...note('c1', 320, 80), width: 200 },
      { ...note('loose', 620, 0), width: 100, height: 100 },
    ]
    w0.spaces = [
      {
        ...w0.spaces[0],
        id: 'p',
        name: 'P',
        nodeIds: ['n1'],
        rect: { x: 0, y: 0, width: 600, height: 400 },
      },
      {
        ...w0.spaces[0],
        id: 'c',
        name: 'C',
        parentSpaceId: 'p',
        nodeIds: ['c1'],
        rect: { x: 300, y: 50, width: 250, height: 300 },
      },
    ]
    const result = await f.create({ nodeIds: ['loose'] })
    const w = f.workspace()
    const p = w.spaces.find(candidate => candidate.id === 'p')!
    const c = w.spaces.find(candidate => candidate.id === 'c')!
    const group = w.spaces.find(candidate => candidate.id === 'group')!
    expect(rectsOverlap(p.rect!, group.rect!)).toBe(false)
    expect(isRectInsideRect(c.rect!, p.rect!)).toBe(true)
    const dx = p.rect!.x - 0
    expect(dx).not.toBe(0)
    expect(c.rect).toEqual({ x: 300 + dx, y: 50, width: 250, height: 300 })
    expect(w.nodes.find(node => node.id === 'c1')!.position).toEqual({ x: 320 + dx, y: 80 })
    expect(w.nodes.find(node => node.id === 'n1')!.position).toEqual({ x: 20 + dx, y: 40 })
    expect(result.pushed.map(item => item.id).toSorted()).toEqual(['c', 'p'])
  })

  it('pushes a root node the wrap covers but does not select, and never makes it a member', async () => {
    const f = fixture()
    const w0 = f.workspace()
    // A row A, C, B on the root canvas; group A and B only.
    w0.nodes = [note('a', 0, 0), note('mid', 400, 0), note('b', 800, 0), ...w0.nodes.slice(2)]
    w0.nodes[1].title = 'Middle'
    const result = await f.create({ nodeIds: ['a', 'b'] })
    const w = f.workspace()
    const space = w.spaces.find(candidate => candidate.id === 'group')!
    expect(space.nodeIds).toEqual(['a', 'b'])
    const mid = w.nodes.find(node => node.id === 'mid')!
    // The shared Create Space planner takes the shortest way out (here: above the new Space).
    expect(rectsOverlap(frameOf(mid), space.rect!)).toBe(false)
    expect(mid.position).not.toEqual({ x: 400, y: 0 })
    expect(result.pushed).toContainEqual({
      id: 'mid',
      kind: 'node',
      title: 'Middle',
      from: { x: 400, y: 0 },
      to: mid.position,
    })
    expect(w.spaces.some(candidate => candidate.nodeIds.includes('mid'))).toBe(false)
  })

  it('reports a dry run with the rectangle and membership changes and writes nothing', async () => {
    const f = fixture()
    const result = await f.create({ nodeIds: ['a', 'c'], dryRun: true })
    expect(result).toMatchObject({
      dryRun: true,
      revision: 1,
      wrappedNodeIds: ['a'],
      movedNodeIds: ['c'],
      space: { nodeIds: expect.arrayContaining(['a', 'c']), rect: expect.any(Object) },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('refuses an unknown node without writing', async () => {
    const f = fixture()
    await expect(f.create({ nodeIds: ['missing'] })).rejects.toMatchObject({
      code: 'node.not_found',
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('keeps plain top-level creation automatic and reports no warnings', async () => {
    const f = fixture()
    const result = await f.create({})
    expect(result).toMatchObject({ wrappedNodeIds: [], movedNodeIds: [], warnings: [] })
    expect(f.workspace().spaces.find(space => space.id === 'group')!.nodeIds).toEqual([])
  })
})
