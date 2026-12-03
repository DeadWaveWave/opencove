import { describe, expect, it } from 'vitest'
import {
  resolveBestMount,
  resolveSpaceMountContext,
} from '../../../src/contexts/space/application/resolveSpaceMountContext'
import type { MountDto } from '../../../src/shared/contracts/dto'

function createMount(overrides: Partial<MountDto>): MountDto {
  return {
    mountId: 'mount-1',
    projectId: 'project-1',
    name: 'Primary',
    sortOrder: 0,
    endpointId: 'local',
    targetId: 'target-1',
    rootPath: '/repo',
    rootUri: 'file:///repo',
    createdAt: '2026-05-10T00:00:00.000Z',
    updatedAt: '2026-05-10T00:00:00.000Z',
    ...overrides,
  }
}

describe('resolveSpaceMountContext', () => {
  it('keeps a nested working directory when the selected mount is valid', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/repo/worktrees/feature-a',
        targetMountId: 'mount-1',
      },
      workspacePath: '/repo',
      mounts: [createMount({})],
    })

    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.workingDirectory).toBe('/repo/worktrees/feature-a')
    expect(resolved.repair).toBeNull()
  })

  it('keeps a macOS realpath worktree directory under a symlinked /var mount root', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/private/var/folders/demo/repo/.opencove/worktrees/feature-a',
        targetMountId: 'mount-1',
      },
      workspacePath: '/var/folders/demo/repo',
      mounts: [
        createMount({
          rootPath: '/var/folders/demo/repo',
          rootUri: 'file:///var/folders/demo/repo',
        }),
      ],
    })

    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.workingDirectory).toBe(
      '/private/var/folders/demo/repo/.opencove/worktrees/feature-a',
    )
    expect(resolved.repair).toBeNull()
  })

  it('repairs stale target mounts by inferring the mount from directoryPath', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/repo/worktrees/feature-a',
        targetMountId: 'mount-stale',
      },
      workspacePath: '/repo',
      mounts: [createMount({})],
    })

    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.workingDirectory).toBe('/repo/worktrees/feature-a')
    expect(resolved.repair).toEqual({
      targetMountId: 'mount-1',
      directoryPath: '/repo/worktrees/feature-a',
    })
  })

  it('clears a selected mount instead of repairing an external linked worktree to the mount root', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/external/worktrees/feature-a',
        targetMountId: 'mount-1',
      },
      workspacePath: '/repo',
      mounts: [createMount({})],
    })

    expect(resolved.mount).toBeNull()
    expect(resolved.workingDirectory).toBe('/external/worktrees/feature-a')
    expect(resolved.repair).toEqual({
      targetMountId: null,
      directoryPath: '/external/worktrees/feature-a',
    })
  })

  // #888: one invariant. A local Space whose directory is outside its mount's root has no mount.
  it('clears a valid selected local mount when the directory is outside its root', () => {
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: '/outside/dir', targetMountId: 'mount-1' },
      workspacePath: '/repo',
      mounts: [createMount({})],
      remote: 'keep',
    })

    expect(resolved.mount).toBeNull()
    expect(resolved.scope).toBeNull()
    expect(resolved.repair).toEqual({ targetMountId: null, directoryPath: '/outside/dir' })
  })

  // A null mount means the local filesystem; a Worker's path must never be read from the local disk.
  it('keeps a remote mount, with no repair, when the directory is outside its root and remote is keep', () => {
    const remoteMount = createMount({
      endpointId: 'worker-1',
      rootPath: '/srv/project',
      rootUri: 'file:///srv/project',
    })
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: '/srv/elsewhere', targetMountId: 'mount-1' },
      workspacePath: '/srv/project',
      mounts: [remoteMount],
      remote: 'keep',
    })

    expect(resolved.mount).toBe(remoteMount)
    expect(resolved.workingDirectory).toBe('/srv/elsewhere')
    expect(resolved.repair).toBeNull()
  })

  it('still clears a remote mount when the directory is outside its root and remote is not passed', () => {
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: '/srv/elsewhere', targetMountId: 'mount-1' },
      workspacePath: '/srv/project',
      mounts: [
        createMount({
          endpointId: 'worker-1',
          rootPath: '/srv/project',
          rootUri: 'file:///srv/project',
        }),
      ],
    })

    expect(resolved.mount).toBeNull()
    expect(resolved.repair).toEqual({ targetMountId: null, directoryPath: '/srv/elsewhere' })
  })

  it('uses child boundary scope as the working directory and repairs projection drift', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/repo',
        targetMountId: 'mount-1',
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
      },
      workspacePath: '/repo',
      mounts: [createMount({})],
    })

    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.workingDirectory).toBe('/repo/packages/app')
    expect(resolved.scope).toEqual({
      rootPath: '/repo/packages/app',
      rootUri: 'file:///repo/packages/app',
    })
    expect(resolved.repair).toEqual({
      targetMountId: 'mount-1',
      directoryPath: '/repo/packages/app',
    })
  })
})

describe('resolveBestMount Windows drive roots', () => {
  it('matches a subfolder under a drive-root mount (D:\\)', () => {
    const mounts = [createMount({ rootPath: 'D:\\', rootUri: 'file:///D:/' })]
    expect(resolveBestMount(mounts, 'D:\\work1\\deploy-panel')?.mountId).toBe('mount-1')
  })

  it('matches the drive root itself', () => {
    const mounts = [createMount({ rootPath: 'D:\\', rootUri: 'file:///D:/' })]
    expect(resolveBestMount(mounts, 'D:\\')?.mountId).toBe('mount-1')
  })

  it('matches a subfolder under a nested Windows mount root', () => {
    const mounts = [createMount({ rootPath: 'D:\\work1', rootUri: 'file:///D:/work1' })]
    expect(resolveBestMount(mounts, 'D:\\work1\\opencove')?.mountId).toBe('mount-1')
  })

  it('returns null for a directory outside every mount', () => {
    const mounts = [createMount({ rootPath: 'D:\\work1', rootUri: 'file:///D:/work1' })]
    expect(resolveBestMount(mounts, 'D:\\work2\\game')).toBeNull()
  })
})
