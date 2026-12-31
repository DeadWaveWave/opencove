// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveWorkspaceAgentLaunchBinding } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared'
import { fenceUriWithinRoot } from '../../../src/app/main/controlSurface/topology/fileUriScope'
import { toFileUri } from '../../../src/contexts/filesystem/domain'
import { MOUNT_PATH_SCOPE_ROWS } from '../shared/mountPathScope.table'

// #892: the renderer's own agent binding follows the shared mount path rule. A remote binding is
// kept, and a directory outside its mount is refused with the registry reason.
function stubMounts(endpointId: string, rootPath: string, canonicalRootPath?: string): void {
  window.opencoveApi = {
    controlSurface: {
      invoke: vi.fn(async () => ({
        mounts: [
          {
            mountId: 'mount-1',
            projectId: 'project-1',
            name: 'Primary',
            sortOrder: 0,
            endpointId,
            targetId: 'target-1',
            rootPath,
            rootUri: `file://${rootPath}`,
            canonicalRootPath,
            createdAt: '',
            updatedAt: '',
          },
        ],
      })),
    },
  } as unknown as typeof window.opencoveApi
}

/** A new session in a Space with this folder, bound to the mount unless another is given. */
function bind(
  directoryPath: string,
  workspacePath = '/srv/project',
  targetMountId: string | null = 'mount-1',
) {
  return resolveWorkspaceAgentLaunchBinding({
    workspaceId: 'project-1',
    workspacePath,
    targetSpace: {
      id: 'space-1',
      name: 'space-1',
      directoryPath,
      targetMountId,
      labelColor: null,
      nodeIds: [],
      rect: null,
    },
  })
}

describe('resolveWorkspaceAgentLaunchBinding on a remote mount', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('refuses a directory outside the mount with the registry reason', async () => {
    stubMounts('worker-1', '/srv/project')
    await expect(bind('/srv/elsewhere')).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'space_outside_worker_mount' },
    })
  })

  it('keeps a directory inside the mount', async () => {
    stubMounts('worker-1', '/srv/project')
    await expect(bind('/srv/project/pkg')).resolves.toEqual({
      mountId: 'mount-1',
      executionDirectory: '/srv/project/pkg',
    })
  })

  it('starts a Space with a folder outside a local mount there, without the mount', async () => {
    stubMounts('local', '/srv/project')
    await expect(bind('/srv/elsewhere')).resolves.toEqual({
      mountId: null,
      executionDirectory: '/srv/elsewhere',
    })
  })

  // #995: the Worker's root is a symlink and the Space was saved with the root's real path.
  it('launches a directory that names the root by its real path as the mount spells it', async () => {
    stubMounts('worker-1', '/srv/project', '/data/project')
    await expect(bind('/data/project/pkg')).resolves.toEqual({
      mountId: 'mount-1',
      executionDirectory: '/srv/project/pkg',
    })
    await expect(bind('/data/project2/pkg')).rejects.toMatchObject({
      details: { reason: 'space_outside_worker_mount' },
    })
  })

  // As `spellSpaceDirectory` says: a local worktree runs without a mount, as one beside the root.
  it('launches a local worktree in the directory it was saved with', async () => {
    stubMounts('local', '/srv/project', '/data/project')
    await expect(bind('/data/project/pkg')).resolves.toEqual({
      mountId: null,
      executionDirectory: '/data/project/pkg',
    })
  })

  // The same table as the fence and the resolver: refuse exactly what is not inside the mount.
  it.each(
    MOUNT_PATH_SCOPE_ROWS.filter(
      row => row.root.trim() && row.path.trim() && !row.root.includes('://'),
    ),
  )('follows the shared table: $name', async row => {
    window.opencoveApi = {
      controlSurface: {
        invoke: vi.fn(async () => ({
          mounts: [
            {
              mountId: 'mount-1',
              projectId: 'project-1',
              name: 'Primary',
              sortOrder: 0,
              endpointId: 'worker-1',
              targetId: 'target-1',
              rootPath: row.root,
              rootUri: row.root,
              createdAt: '',
              updatedAt: '',
            },
          ],
        })),
      },
    } as unknown as typeof window.opencoveApi
    const outcome = bind(row.path, row.root)
    if (row.expected === 'outside') {
      await expect(outcome).rejects.toMatchObject({
        details: { reason: 'space_outside_worker_mount' },
      })
    } else {
      await expect(outcome).resolves.toMatchObject({
        mountId: 'mount-1',
        executionDirectory: row.expected === 'exact' ? row.path : row.rebased,
      })
    }
  })

  // B1: a folder that differs from the mount root only in letter case is launched on the root's own
  // spelling, so what the renderer sends passes the Main fence (which compares segments exactly).
  describe.each([
    ['remote', 'worker-1'],
    ['local', 'local'],
  ])('a case-only directory on a %s mount', (_name, endpointId) => {
    const root = 'C:\\Work\\Repo'

    function stubWindowsMount(): void {
      window.opencoveApi = {
        controlSurface: {
          invoke: vi.fn(async () => ({
            mounts: [
              {
                mountId: 'mount-1',
                projectId: 'project-1',
                name: 'Primary',
                sortOrder: 0,
                endpointId,
                targetId: 'target-1',
                rootPath: root,
                rootUri: 'file:///C:/Work/Repo',
                createdAt: '',
                updatedAt: '',
              },
            ],
          })),
        },
      } as unknown as typeof window.opencoveApi
    }

    function expectFenced(executionDirectory: string): void {
      expect(
        fenceUriWithinRoot('file:///C:/Work/Repo', toFileUri(executionDirectory)),
      ).not.toBeNull()
    }

    it('is rebased onto the mount root when the Space is bound to the mount', async () => {
      stubWindowsMount()
      const binding = await bind('C:\\work\\repo\\x', root)
      expect(binding).toEqual({ mountId: 'mount-1', executionDirectory: 'C:\\Work\\Repo\\x' })
      expectFenced(binding.executionDirectory)
    })

    it('is rebased when the mount is inferred from the directory', async () => {
      stubWindowsMount()
      const binding = await bind('C:\\work\\repo\\x', root, null)
      expect(binding).toEqual({ mountId: 'mount-1', executionDirectory: 'C:\\Work\\Repo\\x' })
      expectFenced(binding.executionDirectory)
    })

    it('keeps an exact directory as it is', async () => {
      stubWindowsMount()
      await expect(bind('C:\\Work\\Repo\\x', root)).resolves.toEqual({
        mountId: 'mount-1',
        executionDirectory: 'C:\\Work\\Repo\\x',
      })
    })
  })
})
