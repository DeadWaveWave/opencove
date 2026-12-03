import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveWorkspaceAgentLaunchBinding } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceAgentLaunch.shared'
import { MOUNT_PATH_SCOPE_ROWS } from '../shared/mountPathScope.table'

// #892: the renderer's own agent binding follows the shared mount path rule. A remote binding is
// kept, and a directory outside its mount is refused with the registry reason.
function stubMounts(endpointId: string, rootPath: string): void {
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
            createdAt: '',
            updatedAt: '',
          },
        ],
      })),
    },
  } as unknown as typeof window.opencoveApi
}

function bind(executionDirectory: string, workspacePath = '/srv/project') {
  return resolveWorkspaceAgentLaunchBinding({
    workspaceId: 'project-1',
    workspacePath,
    currentMountId: 'mount-1',
    executionDirectory,
    targetSpace: null,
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

  it('leaves a local mount as it was: out-of-root is not refused here', async () => {
    stubMounts('local', '/srv/project')
    await expect(bind('/srv/elsewhere')).resolves.toEqual({
      mountId: 'mount-1',
      executionDirectory: '/srv/elsewhere',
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
      await expect(outcome).resolves.toMatchObject({ mountId: 'mount-1' })
    }
  })
})
