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
      expect(result.current.binding).toMatchObject({
        status: 'ready',
        mountId: 'mount-1',
        remoteMount: false,
      }),
    )
  })

  it('heals a Space whose stored mount does not contain its directory, with one write', async () => {
    stubMounts([mountOf({})])
    const { result, commitSpaceRepair, rerender } = render(spaceOf())
    await waitFor(() => expect(commitSpaceRepair).toHaveBeenCalledTimes(1))
    // The Space in the store still has the old values: the binding is not for it yet.
    expect(result.current.binding).toEqual({ status: 'resolving' })
    const [recipe] = commitSpaceRepair.mock.calls[0] as [
      (spaces: WorkspaceSpaceState[]) => WorkspaceSpaceState[],
    ]
    expect(recipe([spaceOf()])).toEqual([spaceOf({ targetMountId: null })])

    // The store now holds the repaired Space; resolving it again writes nothing more.
    rerender({ current: spaceOf({ targetMountId: null }) })
    expect(result.current.binding).toMatchObject({
      status: 'ready',
      mountId: null,
      remoteMount: false,
    })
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
    expect(result.current.binding).toMatchObject({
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
    expect(result.current.binding).toMatchObject({ status: 'ready', mountId: 'mount-1' })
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
    const { result, rerender, commitSpaceRepair } = render(spaceOf({ directoryPath: '/repo/sub' }))
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    invoke.mockImplementation(async () => ({
      projectId: WORKSPACE_ID,
      mounts: [mountOf({ mountId: 'mount-2', rootPath: '/repo/sub', rootUri: 'file:///repo/sub' })],
    }))
    act(() => result.current.rebind())
    await waitFor(() => expect(commitSpaceRepair).toHaveBeenCalledTimes(1))
    rerender({ current: spaceOf({ directoryPath: '/repo/sub', targetMountId: 'mount-2' }) })
    await waitFor(() => expect(result.current.binding).toMatchObject({ mountId: 'mount-2' }))
  })

  // The explorer never reads through a binding resolved for another directory or mount id than the
  // Space has now (a worktree switch, a CLI worktree.create, a sync while it is open).
  it('resolves again, and shows the resolving state, when the Space directory and mount change', async () => {
    const invoke = stubMounts([
      mountOf({}),
      mountOf({ mountId: 'mount-2', rootPath: '/other', rootUri: 'file:///other' }),
    ])
    const { result, rerender } = render(spaceOf({ directoryPath: '/repo/sub' }))
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toMatchObject({ mountId: 'mount-1' })
    expect(invoke).toHaveBeenCalledTimes(1)

    rerender({ current: spaceOf({ directoryPath: '/other/x', targetMountId: 'mount-2' }) })
    expect(result.current.binding).toEqual({ status: 'resolving' })
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(invoke).toHaveBeenCalledTimes(2)
    expect(result.current.binding).toMatchObject({ mountId: 'mount-2' })
  })

  it('does not return to the resolving state, or write a second time, after its own heal', async () => {
    const invoke = stubMounts([mountOf({})])
    const statuses: string[] = []
    const commitSpaceRepair = vi.fn()
    const view = renderHook(
      ({ current }: { current: WorkspaceSpaceState }) => {
        const value = useExplorerMountBinding({
          workspaceId: WORKSPACE_ID,
          workspacePath: '/repo',
          space: current,
          commitSpaceRepair,
        })
        statuses.push(value.binding.status)
        return value
      },
      { initialProps: { current: spaceOf() } },
    )
    await waitFor(() => expect(commitSpaceRepair).toHaveBeenCalledTimes(1))
    // The store now holds the repaired Space.
    const before = statuses.length
    view.rerender({ current: spaceOf({ targetMountId: null }) })
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50))
    })

    expect(commitSpaceRepair).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(view.result.current.binding).toMatchObject({ status: 'ready', mountId: null })
    expect(statuses.slice(before)).not.toContain('resolving')
  })

  it('does not know whether the stored mount is remote when the mounts cannot be listed', async () => {
    stubMounts(new Error('mount.list failed'))
    const { result } = render(spaceOf())
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toMatchObject({ mountId: 'mount-1', remoteMount: null })
  })

  it('knows the explorer is local when the mounts cannot be listed and the Space has no mount', async () => {
    stubMounts(new Error('mount.list failed'))
    const { result } = render(spaceOf({ targetMountId: null }))
    await waitFor(() => expect(result.current.binding.status).toBe('ready'))
    expect(result.current.binding).toMatchObject({ mountId: null, remoteMount: false })
  })

  function deferredMounts(): {
    answer: (index: number, mounts: MountDto[]) => void
    invoke: ReturnType<typeof vi.fn>
  } {
    const resolvers: Array<(value: unknown) => void> = []
    const invoke = vi.fn(
      async () =>
        await new Promise(resolve => {
          resolvers.push(resolve)
        }),
    )
    window.opencoveApi = { controlSurface: { invoke } } as unknown as typeof window.opencoveApi
    return {
      invoke,
      answer: (index, mounts) => resolvers[index]({ projectId: WORKSPACE_ID, mounts }),
    }
  }

  it('drops the answer of a resolution that a Space or workspace switch replaced', async () => {
    const { answer, invoke } = deferredMounts()
    const view = renderHook(
      ({ id, workspaceId }: { id: string; workspaceId: string }) =>
        useExplorerMountBinding({
          workspaceId,
          workspacePath: '/repo',
          space: spaceOf({ id, directoryPath: '/repo/sub' }),
          commitSpaceRepair: vi.fn(),
        }),
      { initialProps: { id: 'space-1', workspaceId: WORKSPACE_ID } },
    )
    view.rerender({ id: 'space-2', workspaceId: WORKSPACE_ID })
    view.rerender({ id: 'space-2', workspaceId: 'workspace-2' })
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(3))

    // The newest answers first, the replaced ones after it: they must not win.
    await act(async () => {
      answer(2, [mountOf({ endpointId: 'worker-1' })])
    })
    await waitFor(() =>
      expect(view.result.current.binding).toMatchObject({ status: 'ready', remoteMount: true }),
    )
    await act(async () => {
      answer(0, [mountOf({})])
      answer(1, [mountOf({})])
    })
    expect(view.result.current.binding).toMatchObject({ remoteMount: true })
  })

  it('sets no state when it unmounts while a resolution is pending', async () => {
    const { answer, invoke } = deferredMounts()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const view = render(spaceOf({ directoryPath: '/repo/sub' }))
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => {
      answer(0, [mountOf({})])
    })
    expect(view.commitSpaceRepair).not.toHaveBeenCalled()
    expect(errors).not.toHaveBeenCalled()
  })
})
