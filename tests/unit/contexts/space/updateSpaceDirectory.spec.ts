import { describe, expect, it } from 'vitest'
import { resolveRootCanvasDirectory } from '../../../../src/contexts/space/application/rootCanvasDirectory'
import { computeSpaceDirectoryUpdate } from '../../../../src/contexts/space/application/updateSpaceDirectory'

const rootDirectory = resolveRootCanvasDirectory({
  projectId: 'workspace-1',
  workspacePath: '/repo',
  mounts: null,
})

describe('computeSpaceDirectoryUpdate', () => {
  it('updates directory and name while preserving other fields', () => {
    const spaces = [
      {
        id: 'space-1',
        name: 'Inbox',
        directoryPath: '',
        nodeIds: ['n1'],
        rect: { x: 1, y: 2, width: 3, height: 4 },
      },
    ]

    const result = computeSpaceDirectoryUpdate({
      rootDirectory,
      spaces,
      spaceId: 'space-1',
      directoryPath: '/repo/.opencove/worktrees/feat-inbox',
      options: { renameSpaceTo: 'feat/inbox' },
    })

    expect(result?.nextSpaces).toEqual([
      {
        ...spaces[0],
        name: 'feat/inbox',
        directoryPath: '/repo/.opencove/worktrees/feat-inbox',
        boundary: {
          allowedMountIds: [],
          scopesByMountId: {},
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
      },
    ])
    expect(result?.previousDirectoryPath).toBeNull()
    expect(result?.targetNodeIds.has('n1')).toBe(true)
  })

  it('archives the target space', () => {
    const spaces = [
      { id: 'space-1', name: 'A', directoryPath: '/repo', nodeIds: [] },
      { id: 'space-2', name: 'B', directoryPath: '/repo/b', nodeIds: [] },
    ]

    const result = computeSpaceDirectoryUpdate({
      rootDirectory,
      spaces,
      spaceId: 'space-1',
      directoryPath: '/repo',
      options: { archiveSpace: true },
    })

    expect(result?.nextSpaces).toEqual([spaces[1]])
    expect(result?.archiveSpace).toBe(true)
  })

  it('archives descendant child spaces with the parent', () => {
    const spaces = [
      { id: 'parent', name: 'Parent', directoryPath: '/repo', nodeIds: ['node-a'] },
      {
        id: 'child',
        name: 'Child',
        directoryPath: '/repo/packages/app',
        parentSpaceId: 'parent',
        nodeIds: ['node-b'],
      },
      { id: 'sibling', name: 'Sibling', directoryPath: '/repo/other', nodeIds: ['node-c'] },
    ]

    const result = computeSpaceDirectoryUpdate({
      rootDirectory,
      spaces,
      spaceId: 'parent',
      directoryPath: '/repo',
      options: { archiveSpace: true },
    })

    expect(result?.nextSpaces).toEqual([spaces[2]])
    expect([...Array.from(result?.targetNodeIds ?? [])].sort()).toEqual(['node-a', 'node-b'])
  })

  it('cascades directory projection to child spaces that inherited the parent scope', () => {
    const spaces = [
      {
        id: 'parent',
        name: 'Parent',
        directoryPath: '/repo',
        targetMountId: 'mount-1',
        nodeIds: [],
      },
      {
        id: 'child-inherited',
        name: 'Child',
        directoryPath: '/repo',
        targetMountId: 'mount-1',
        parentSpaceId: 'parent',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: {
            'mount-1': {
              rootPath: '/repo',
              rootUri: 'file:///repo',
            },
          },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
        nodeIds: [],
      },
      {
        id: 'child-custom',
        name: 'Custom Child',
        directoryPath: '/repo/packages/app',
        targetMountId: 'mount-1',
        parentSpaceId: 'parent',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: {
            'mount-1': {
              rootPath: '/repo/packages/app',
              rootUri: 'file:///repo/packages/app',
            },
          },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
        nodeIds: [],
      },
    ]

    const result = computeSpaceDirectoryUpdate({
      rootDirectory,
      spaces,
      spaceId: 'parent',
      directoryPath: '/repo-next',
    })

    const inheritedChild = result?.nextSpaces.find(space => space.id === 'child-inherited')
    const customChild = result?.nextSpaces.find(space => space.id === 'child-custom')

    expect(inheritedChild?.directoryPath).toBe('/repo-next')
    expect(inheritedChild?.boundary?.scopesByMountId['mount-1']).toEqual({
      rootPath: '/repo-next',
      rootUri: 'file:///repo-next',
    })
    expect(customChild?.directoryPath).toBe('/repo/packages/app')
    expect(customChild?.boundary?.scopesByMountId['mount-1']?.rootPath).toBe('/repo/packages/app')
  })

  it('can clear a stale target mount when binding a space to an external worktree', () => {
    const spaces = [
      {
        id: 'space-1',
        name: 'Feature',
        directoryPath: '/repo',
        targetMountId: 'mount-1',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: {
            'mount-1': {
              rootPath: '/repo',
              rootUri: 'file:///repo',
            },
          },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
        nodeIds: [],
      },
    ]

    const result = computeSpaceDirectoryUpdate({
      rootDirectory,
      spaces,
      spaceId: 'space-1',
      directoryPath: '/external/worktrees/feature-a',
      options: { renameSpaceTo: 'feature/a', targetMountId: null },
    })

    expect(result?.nextSpaces[0]).toMatchObject({
      id: 'space-1',
      name: 'feature/a',
      directoryPath: '/external/worktrees/feature-a',
      targetMountId: null,
      boundary: {
        allowedMountIds: [],
        scopesByMountId: {},
        allowedPluginIds: null,
        capabilities: null,
        trustLevel: null,
      },
    })
  })

  // #888: with the project's mounts, a directory outside the Space's mount root leaves no mount.
  describe('with the project mounts', () => {
    const mount = {
      mountId: 'mount-1',
      projectId: 'p',
      name: 'Primary',
      sortOrder: 0,
      endpointId: 'local',
      targetId: 't',
      rootPath: '/repo',
      rootUri: 'file:///repo',
      createdAt: '2026-05-10T00:00:00.000Z',
      updatedAt: '2026-05-10T00:00:00.000Z',
    }
    const mountedSpace = {
      id: 'space-1',
      name: 'Inbox',
      directoryPath: '/repo',
      targetMountId: 'mount-1',
      nodeIds: [],
    }
    const update = (directoryPath: string, options: Record<string, unknown>) =>
      computeSpaceDirectoryUpdate({
        rootDirectory,
        spaces: [mountedSpace],
        spaceId: 'space-1',
        directoryPath,
        options,
      })?.nextSpaces[0]

    it('clears the mount for a directory outside its root', () => {
      expect(update('/external/wt', { mounts: [mount] })?.targetMountId).toBeNull()
    })

    it('keeps a remote mount for a directory outside its root', () => {
      expect(
        update('/external/wt', { mounts: [{ ...mount, endpointId: 'worker-1' }] })?.targetMountId,
      ).toBe('mount-1')
    })

    it('keeps the mount for a directory inside its root', () => {
      expect(update('/repo/.opencove/worktrees/wt', { mounts: [mount] })?.targetMountId).toBe(
        'mount-1',
      )
    })

    it('keeps the mount when no mounts are given, and lets an explicit target win', () => {
      expect(update('/external/wt', {})?.targetMountId).toBe('mount-1')
      expect(
        update('/external/wt', { mounts: [mount], targetMountId: 'mount-2' })?.targetMountId,
      ).toBe('mount-2')
    })
  })

  // #981: a remote project before its locations are listed. A Space without a directory of its own
  // is not taken to have been in the project's allocated metadata directory.
  it('moves no child along when the previous directory is not known', () => {
    const base = { name: 'Space', nodeIds: [], rect: null }
    const update = (root: typeof rootDirectory, childDirectory: string) =>
      computeSpaceDirectoryUpdate({
        rootDirectory: root,
        spaces: [
          { ...base, id: 'parent', directoryPath: '' },
          { ...base, id: 'child', parentSpaceId: 'parent', directoryPath: childDirectory },
        ],
        spaceId: 'parent',
        directoryPath: '/srv/work',
        options: { markNodeDirectoryMismatch: true },
      })

    expect(update(null, '/data/projects/workspace-1')).toMatchObject({
      previousDirectoryPath: null,
      nextSpaces: [{ directoryPath: '/srv/work' }, { directoryPath: '/data/projects/workspace-1' }],
    })
    expect(update(rootDirectory, '/repo')).toMatchObject({
      previousDirectoryPath: null,
      nextSpaces: [{ directoryPath: '/srv/work' }, { directoryPath: '/srv/work' }],
    })
  })
})
