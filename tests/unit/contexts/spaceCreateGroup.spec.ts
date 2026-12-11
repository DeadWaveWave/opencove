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

  it('refuses a wrap that would overlap a sibling Space unless allowOverlap', async () => {
    const f = fixture()
    f.workspace().nodes.push(note('d', 1900, 300))
    await expect(f.create({ nodeIds: ['b', 'd'] })).rejects.toMatchObject({
      code: 'layout.would_overlap',
      details: { next: expect.arrayContaining([expect.stringContaining('--allow-overlap')]) },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    const allowed = await f.create({ nodeIds: ['b', 'd'], allowOverlap: true })
    expect(allowed.warnings).toEqual(['space_overlap'])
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
