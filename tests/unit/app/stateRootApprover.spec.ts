// @vitest-environment node
import fs from 'node:fs/promises'
import { mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApprovedWorkspaceStoreForPath } from '../../../src/contexts/workspace/infrastructure/approval/ApprovedWorkspaceStoreCore'
import {
  createStateRootApprover,
  listPersistedWorkspaceApprovalRoots,
} from '../../../src/platform/persistence/sqlite/stateRootApproval'

// #427 round 2: the approver is fail-closed (it settles only when every root is approved and rejects
// when one cannot be), approves a Space directory exactly as the startup gate does, and approving
// many new roots is not quadratic.

function stateOf(workspaces: Array<{ path: string; spaceDirectories?: string[] }>) {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'w0',
    workspaces: workspaces.map((workspace, index) => ({
      id: `w${index}`,
      name: `w${index}`,
      path: workspace.path,
      worktreesRoot: '',
      pullRequestBaseBranchOptions: [],
      spaceArchiveRecords: [],
      viewport: { x: 0, y: 0, zoom: 1 },
      isMinimapVisible: true,
      spaces: (workspace.spaceDirectories ?? []).map((directoryPath, spaceIndex) => ({
        id: `s${index}-${spaceIndex}`,
        name: 'Space',
        directoryPath,
        labelColor: null,
        nodeIds: [],
        rect: null,
      })),
      activeSpaceId: null,
      nodes: [],
    })),
    settings: {},
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createStateRootApprover', () => {
  it('waits for every registerRoot before it settles', async () => {
    const finished: string[] = []
    const approve = createStateRootApprover({
      registerRoot: async rootPath => {
        await new Promise(resolve => setTimeout(resolve, 20))
        finished.push(rootPath)
      },
    })

    await approve(stateOf([{ path: '/srv/a' }, { path: '/srv/b' }]))

    expect(finished.sort()).toEqual(['/srv/a', '/srv/b'])
  })

  it('rejects, and so blocks the write, when a root cannot be approved', async () => {
    const approve = createStateRootApprover({
      registerRoot: async rootPath => {
        if (rootPath === '/srv/b') {
          throw new Error('approval store unavailable')
        }
      },
    })

    await expect(approve(stateOf([{ path: '/srv/a' }, { path: '/srv/b' }]))).rejects.toThrow(
      'approval store unavailable',
    )
  })

  it('approves a Space directory outside its workspace root, as the startup gate does', async () => {
    const registered: string[] = []
    const state = stateOf([{ path: '/srv/project', spaceDirectories: ['/elsewhere/space-dir'] }])

    await createStateRootApprover({
      registerRoot: async rootPath => void registered.push(rootPath),
    })(state)

    expect(listPersistedWorkspaceApprovalRoots(state)).toEqual([
      '/srv/project',
      '/elsewhere/space-dir',
    ])
    expect(registered.sort()).toEqual(['/elsewhere/space-dir', '/srv/project'])
  })

  it('approves new roots with one snapshot write, not one per root, and skips covered roots', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-approver-batch-')))
    const store = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
    await store.registerRoot(join(dir, 'parent'))
    const rename = vi.spyOn(fs, 'rename')
    const approve = createStateRootApprover(store)
    const roots = Array.from({ length: 120 }, (_, index) => join(dir, `project-${index}`))
    const covered = join(dir, 'parent', 'inner', 'deep')

    await approve(stateOf([...roots.map(path => ({ path })), { path: covered }]))

    expect(rename).toHaveBeenCalledTimes(1)
    for (const root of [roots[0]!, roots[119]!, covered]) {
      expect(await store.isPathApproved(root)).toBe(true)
    }
    const persisted = JSON.parse(await fs.readFile(join(dir, 'approved.json'), 'utf8')) as {
      roots: string[]
    }
    expect(persisted.roots).not.toContain(covered)
    expect(persisted.roots).toHaveLength(121)
  })

  it('approves nothing again when every root is already approved', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'opencove-approver-again-')))
    const store = createApprovedWorkspaceStoreForPath(join(dir, 'approved.json'))
    const approve = createStateRootApprover(store)
    const state = stateOf([{ path: join(dir, 'a') }, { path: join(dir, 'b') }])
    await approve(state)
    const rename = vi.spyOn(fs, 'rename')

    await approve(state)

    expect(rename).not.toHaveBeenCalled()
  })
})
