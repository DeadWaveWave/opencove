import { renderHook, waitFor, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MountDto } from '@shared/contracts/dto'
import { useExplorerMountBinding } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useExplorerMountBinding'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

// #888: the explorer reads through the binding the one resolver gives the Space, not through the
// id the Space happens to store. A Space that arrived after startup heals when its explorer opens.

const WORKSPACE_ID = 'workspace-1'

function mountOf(overrides: Partial<MountDto>): MountDto {
  return {
    mountId: 'mount-1',
    projectId: WORKSPACE_ID,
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

function spaceOf(overrides: Partial<WorkspaceSpaceState> = {}): WorkspaceSpaceState {
  return {
    id: 'space-1',
    name: 'Space',
    directoryPath: '/outside/dir',
    targetMountId: 'mount-1',
    labelColor: null,
    nodeIds: [],
    rect: { x: 0, y: 0, width: 1200, height: 800 },
    ...overrides,
  }
}

function stubMounts(mounts: MountDto[] | Error): ReturnType<typeof vi.fn> {
  const invoke = vi.fn(async () => {
    if (mounts instanceof Error) {
      throw mounts
    }
    return { projectId: WORKSPACE_ID, mounts }
  })
  window.opencoveApi = { controlSurface: { invoke } } as unknown as typeof window.opencoveApi
  return invoke
}

function render(space: WorkspaceSpaceState, commitSpaceRepair = vi.fn()) {
  const view = renderHook(
    ({ current }: { current: WorkspaceSpaceState }) =>
      useExplorerMountBinding({
        workspaceId: WORKSPACE_ID,
        workspacePath: '/repo',
        space: current,
        commitSpaceRepair,
      }),
    { initialProps: { current: space } },
  )
  return { ...view, commitSpaceRepair }
}

describe('useExplorerMountBinding', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reads nothing until the mounts are answered', async () => {
    let answer!: () => void
    window.opencoveApi = {
      controlSurface: {
        invoke: vi.fn(
          async () =>
            await new Promise(resolve => {
              answer = () => resolve({ projectId: WORKSPACE_ID, mounts: [mountOf({})] })
            }),
        ),
      },
    } as unknown as typeof window.opencoveApi
    const { result } = render(spaceOf({ directoryPath: '/repo/sub' }))
    expect(result.current.binding).toEqual({ status: 'resolving' })
    answer()
    await waitFor(() =>
      expect(result.current.binding).toEqual({
        status: 'ready',
        mountId: 'mount-1',
        remoteMount: false,
      }),
    )
  })

  it('heals a Space whose stored mount does not contain its directory, with one write', async () => {
    stubMounts([mountOf({})])
    const { result, commitSpaceRepair, rerender } = render(spaceOf())
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))

    expect(result.current.binding).toEqual({ status: 'ready', mountId: null, remoteMount: false })
    expect(commitSpaceRepair).toHaveBeenCalledTimes(1)
    const [recipe] = commitSpaceRepair.mock.calls[0] as [
      (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
    ]
    expect(recipe([spaceOf()])).toEqual([spaceOf({ targetMountId: null })])

    // The store now holds the repaired Space; resolving it again writes nothing more.
    rerender({ current: spaceOf({ targetMountId: null }) })
    act(() => result.current.rebind())
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(commitSpaceRepair).toHaveBeenCalledTimes(1)
  })

  it('writes nothing for a Space inside its mount', async () => {
    stubMounts([mountOf({})])
    const { result, commitSpaceRepair } = render(spaceOf({ directoryPath: '/repo/sub' }))
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toMatchObject({ mountId: 'mount-1' })
    expect(commitSpaceRepair).not.toHaveBeenCalled()
  })

  it('keeps a Worker binding for a directory outside its root, and says it is remote', async () => {
    stubMounts([
      mountOf({
        mountId: 'mount-w',
        endpointId: 'worker-1',
        rootPath: '/srv/project',
        rootUri: 'file:///srv/project',
      }),
    ])
    const { result, commitSpaceRepair } = render(
      spaceOf({ targetMountId: 'mount-w', directoryPath: '/srv/elsewhere' }),
    )
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toEqual({
      status: 'ready',
      mountId: 'mount-w',
      remoteMount: true,
    })
    expect(commitSpaceRepair).not.toHaveBeenCalled()
  })

  it('falls back to the stored id when the mounts cannot be listed', async () => {
    stubMounts(new Error('mount.list failed'))
    const { result, commitSpaceRepair } = render(spaceOf())
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toEqual({
      status: 'ready',
      mountId: 'mount-1',
      remoteMount: false,
    })
    expect(commitSpaceRepair).not.toHaveBeenCalled()
  })

  it('falls back to the stored id when there is no control surface', async () => {
    window.opencoveApi = {} as unknown as typeof window.opencoveApi
    const { result } = render(spaceOf())
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toMatchObject({ mountId: 'mount-1' })
  })

  it('resolves again on rebind, so a mount that appeared meanwhile is used', async () => {
    const invoke = stubMounts(new Error('offline'))
    const { result } = render(spaceOf({ directoryPath: '/repo/sub' }))
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    invoke.mockImplementation(async () => ({
      projectId: WORKSPACE_ID,
      mounts: [mountOf({ mountId: 'mount-2', rootPath: '/repo/sub', rootUri: 'file:///repo/sub' })],
    }))
    act(() => result.current.rebind())
    await waitFor(() =>
      expect(result.current.binding).toEqual({
        status: 'ready',
        mountId: 'mount-2',
        remoteMount: false,
      }),
    )
  })
})
