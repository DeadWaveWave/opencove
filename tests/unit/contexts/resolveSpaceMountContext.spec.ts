import { describe, expect, it } from 'vitest'
import {
  resolveBestMount,
  resolveSpaceMountContext,
} from '../../../src/contexts/space/application/resolveSpaceMountContext'
import { toFileUri } from '../../../src/contexts/filesystem/domain'
import { fenceUriWithinRoot } from '../../../src/app/main/controlSurface/topology/fileUriScope'
import type { MountDto } from '../../../src/shared/contracts/dto'
import { MOUNT_PATH_SCOPE_ROWS } from '../shared/mountPathScope.table'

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
    })

    expect(resolved.mount).toBeNull()
    expect(resolved.scope).toBeNull()
    expect(resolved.repair).toEqual({ targetMountId: null, directoryPath: '/outside/dir' })
  })

  // #892: a null mount means the local filesystem; a Worker's path must never be read from it, and
  // a launch never rewrites the binding. There is no option to ask for this: it is the rule.
  it('keeps a remote mount, with no repair, when the directory is outside its root', () => {
    const remoteMount = createMount({
      endpointId: 'worker-1',
      rootPath: '/srv/project',
      rootUri: 'file:///srv/project',
    })
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: '/srv/elsewhere', targetMountId: 'mount-1' },
      workspacePath: '/srv/project',
      mounts: [remoteMount],
    })

    expect(resolved.mount).toBe(remoteMount)
    expect(resolved.workingDirectory).toBe('/srv/elsewhere')
    expect(resolved.scope).toEqual({ rootPath: '/srv/project', rootUri: 'file:///srv/project' })
    expect(resolved.repair).toBeNull()
    expect(resolved.withinMount).toBe(false)
  })

  it('reports withinMount for a directory inside the mount and for no mount at all', () => {
    expect(
      resolveSpaceMountContext({
        space: { directoryPath: '/repo/a', targetMountId: 'mount-1' },
        workspacePath: '/repo',
        mounts: [createMount({})],
      }).withinMount,
    ).toBe(true)
    expect(
      resolveSpaceMountContext({
        space: { directoryPath: '/outside', targetMountId: 'mount-1' },
        workspacePath: '/repo',
        mounts: [createMount({})],
      }).withinMount,
    ).toBe(true)
  })

  it('rebases a remote Space whose directory differs from the root only in letter case', () => {
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: 'C:\\repo\\sub', targetMountId: 'mount-1' },
      workspacePath: 'C:\\Repo',
      mounts: [
        createMount({
          endpointId: 'worker-1',
          rootPath: 'C:\\Repo',
          rootUri: 'file:///C:/Repo',
        }),
      ],
    })

    expect(resolved.withinMount).toBe(true)
    expect(resolved.workingDirectory).toBe('C:\\Repo\\sub')
    expect(resolved.repair).toEqual({ targetMountId: 'mount-1', directoryPath: 'C:\\Repo\\sub' })
  })

  it('rebases a boundary scope that differs from the root only in letter case', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: 'C:\\Repo',
        targetMountId: 'mount-1',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: {
            'mount-1': { rootPath: 'C:\\repo\\pkg', rootUri: 'file:///C:/repo/pkg' },
          },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
      },
      workspacePath: 'C:\\Repo',
      mounts: [createMount({ rootPath: 'C:\\Repo', rootUri: 'file:///C:/Repo' })],
    })

    expect(resolved.workingDirectory).toBe('C:\\Repo\\pkg')
    expect(resolved.repair?.directoryPath).toBe('C:\\Repo\\pkg')
  })

  // I2: every value the resolver returns passes the mount fence. The boundary root is rebased onto
  // the mount's spelling, so its URI must follow it (B's probe: mount C:\\Work\\Repo, boundary
  // C:\\work\\repo\\sub).
  it.each([
    ['local', 'local'],
    ['remote', 'worker-1'],
  ])(
    'a case-only boundary scope on a %s mount returns a rootUri that passes the fence',
    (_name, endpointId) => {
      const mount = createMount({
        endpointId,
        rootPath: 'C:\\Work\\Repo',
        rootUri: 'file:///C:/Work/Repo',
      })
      const resolved = resolveSpaceMountContext({
        space: {
          directoryPath: 'C:\\work\\repo\\sub\\x',
          targetMountId: 'mount-1',
          boundary: {
            allowedMountIds: ['mount-1'],
            scopesByMountId: {
              'mount-1': { rootPath: 'C:\\work\\repo\\sub', rootUri: 'file:///C:/work/repo/sub' },
            },
            allowedPluginIds: null,
            capabilities: null,
            trustLevel: null,
          },
        },
        workspacePath: 'C:\\Work\\Repo',
        mounts: [mount],
      })

      expect(resolved.scope?.rootPath).toBe('C:\\Work\\Repo\\sub')
      expect(resolved.scope?.rootUri).toBe(toFileUri(resolved.scope?.rootPath as string))
      const scopeUri = resolved.scope?.rootUri as string
      const directoryUri = toFileUri(resolved.workingDirectory)
      expect(fenceUriWithinRoot(mount.rootUri, scopeUri)).toBe(scopeUri)
      expect(fenceUriWithinRoot(mount.rootUri, directoryUri)).toBe(directoryUri)
      expect(fenceUriWithinRoot(scopeUri, directoryUri)).toBe(directoryUri)
    },
  )

  it('keeps the boundary scope URI it was given when its path needs no rebase', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/repo/pkg',
        targetMountId: 'mount-1',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: { 'mount-1': { rootPath: '/repo/pkg', rootUri: 'file:///repo/pkg' } },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
      },
      workspacePath: '/repo',
      mounts: [createMount({})],
    })

    expect(resolved.scope).toEqual({ rootPath: '/repo/pkg', rootUri: 'file:///repo/pkg' })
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

// The shared table, through the resolver: it accepts what the table does not call `outside`, and
// what it hands the launch always passes the fence (I2).
describe('resolveSpaceMountContext follows the shared mount path table', () => {
  const rows = MOUNT_PATH_SCOPE_ROWS.filter(row => row.root.trim() && row.path.trim())

  it.each(rows)('local mount: $name', row => {
    const mount = createMount({ rootPath: row.root, rootUri: row.root })
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: row.path, targetMountId: 'mount-1' },
      workspacePath: row.root,
      mounts: [mount],
    })

    if (row.expected === 'outside') {
      expect(resolved.mount).toBeNull()
      expect(resolved.repair).toEqual({ targetMountId: null, directoryPath: row.path })
      return
    }
    expect(resolved.mount).toBe(mount)
    expect(resolved.withinMount).toBe(true)
    expect(resolved.workingDirectory).toBe(
      row.expected === 'exact' ? row.path : (row.rebased ?? resolved.workingDirectory),
    )
    expect(fenceUriWithinRoot(row.root, resolved.workingDirectory)).toBe(resolved.workingDirectory)
  })

  it.each(rows)('remote mount: $name', row => {
    const mount = createMount({ endpointId: 'worker-1', rootPath: row.root, rootUri: row.root })
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: row.path, targetMountId: 'mount-1' },
      workspacePath: row.root,
      mounts: [mount],
    })

    expect(resolved.mount).toBe(mount)
    expect(resolved.withinMount).toBe(row.expected !== 'outside')
    if (row.expected === 'outside') {
      expect(resolved.repair).toBeNull()
      expect(resolved.workingDirectory).toBe(row.path)
    }
  })
})

// #995: the mount root is a symlink on the Worker, and the Space was saved with the real path.
describe('resolveSpaceMountContext on a root with a second spelling', () => {
  const symlinked = {
    rootPath: '/home/me/project',
    rootUri: 'file:///home/me/project',
    canonicalRootPath: '/data/me/project',
  }

  it('repairs a remote Space onto the mount’s spelling', () => {
    const mount = createMount({ ...symlinked, endpointId: 'worker-1' })
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/data/me/project/.opencove/worktrees/a',
        targetMountId: 'mount-1',
      },
      workspacePath: '/home/me/project',
      mounts: [mount],
    })

    expect(resolved).toMatchObject({
      withinMount: true,
      workingDirectory: '/home/me/project/.opencove/worktrees/a',
      repair: {
        targetMountId: 'mount-1',
        directoryPath: '/home/me/project/.opencove/worktrees/a',
      },
    })
  })

  it('writes a remote boundary scope and its URI the same way', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/data/me/project/pkg/a',
        targetMountId: 'mount-1',
        boundary: {
          allowedMountIds: ['mount-1'],
          scopesByMountId: {
            'mount-1': {
              rootPath: '/data/me/project/pkg',
              rootUri: 'file:///data/me/project/pkg',
            },
          },
          allowedPluginIds: null,
          capabilities: null,
          trustLevel: null,
        },
      },
      workspacePath: '/home/me/project',
      mounts: [createMount({ ...symlinked, endpointId: 'worker-1' })],
    })
    expect(resolved.scope).toEqual({
      rootPath: '/home/me/project/pkg',
      rootUri: 'file:///home/me/project/pkg',
    })
  })

  it('still refuses a remote directory outside both spellings', () => {
    const resolved = resolveSpaceMountContext({
      space: { directoryPath: '/data/me/project2', targetMountId: 'mount-1' },
      workspacePath: '/home/me/project',
      mounts: [createMount({ ...symlinked, endpointId: 'worker-1' })],
    })
    expect(resolved).toMatchObject({ withinMount: false, repair: null })
  })

  it('leaves a local worktree Space on its real path, without a mount', () => {
    const resolved = resolveSpaceMountContext({
      space: {
        directoryPath: '/data/me/project/.opencove/worktrees/a',
        targetMountId: 'mount-1',
      },
      workspacePath: '/home/me/project',
      mounts: [createMount(symlinked)],
    })
    expect(resolved).toMatchObject({
      mount: null,
      workingDirectory: '/data/me/project/.opencove/worktrees/a',
    })
  })

  it('never guesses a mount by its real path: another Worker may have the same one', () => {
    const mounts = [createMount({ ...symlinked, endpointId: 'worker-1' })]
    expect(resolveBestMount(mounts, '/data/me/project/a')).toBeNull()
    expect(
      resolveSpaceMountContext({
        space: { directoryPath: '/data/me/project/a', targetMountId: null },
        workspacePath: '/home/me/project',
        mounts,
      }),
    ).toMatchObject({ mount: null, repair: null })
  })
})
