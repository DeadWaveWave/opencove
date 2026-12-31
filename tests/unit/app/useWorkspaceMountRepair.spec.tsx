import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceMountRepair } from '../../../src/app/renderer/shell/hooks/useWorkspaceMountRepair'
import type {
  WorkspaceSpaceState,
  WorkspaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'

function workspace(id: string): WorkspaceState {
  return {
    id,
    name: id,
    path: `/tmp/${id}`,
    worktreesRoot: `/tmp/${id}`,
    nodes: [],
    spaces: [
      {
        id: `${id}-space`,
        name: id,
        directoryPath: `/tmp/${id}`,
        targetMountId: null,
        labelColor: null,
        nodeIds: [],
        rect: { x: 0, y: 0, width: 400, height: 300 },
      } as WorkspaceSpaceState,
    ],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  } as unknown as WorkspaceState
}

const originalApi = window.opencoveApi

describe('useWorkspaceMountRepair', () => {
  beforeEach(() => {
    useAppStore.setState({ workspaces: [workspace('a'), workspace('b')], activeWorkspaceId: 'a' })
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { platform: 'linux' },
        controlSurface: {
          invoke: vi.fn(async (request: { id: string; payload: { projectId?: string } | null }) => {
            if (request.id === 'mount.list') {
              const projectId = request.payload?.projectId
              return {
                projectId,
                mounts: [
                  {
                    mountId: `mount-${projectId}`,
                    projectId,
                    endpointId: 'local',
                    rootPath: `/tmp/${projectId}`,
                    name: projectId,
                  },
                ],
              }
            }
            return null
          }),
        },
      },
    })
  })

  afterEach(() => {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: originalApi,
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('writes both repaired workspaces in one store notification, then requests the flush once', async () => {
    const events: string[] = []
    const unsubscribe = useAppStore.subscribe(() => events.push('write'))
    const requestPersistFlush = vi.fn(() => events.push('flush'))

    renderHook(() =>
      useWorkspaceMountRepair({
        enabled: true,
        requestPersistFlush,
      }),
    )

    await waitFor(() => expect(requestPersistFlush).toHaveBeenCalled())
    unsubscribe()

    expect(events).toEqual(['write', 'flush'])
    const { workspaces } = useAppStore.getState()
    expect(workspaces.map(item => item.spaces[0].targetMountId)).toEqual(['mount-a', 'mount-b'])
  })

  // The repair reads the documents when it starts and applies to them as they are when it ends: a
  // write meanwhile neither restarts it nor is overwritten by it.
  it('is not restarted by a document write while it runs, and keeps what the write changed', async () => {
    const invoke = vi.mocked(window.opencoveApi.controlSurface.invoke)
    const listed: string[] = []
    const baseInvoke = invoke.getMockImplementation()!
    invoke.mockImplementation(async request => {
      if (request.id === 'mount.list') {
        listed.push((request.payload as { projectId: string }).projectId)
        if (listed.length === 1) {
          // The user renames the Space of the first project while the repair is listing mounts.
          useAppStore.setState({
            workspaces: useAppStore
              .getState()
              .workspaces.map(item =>
                item.id === 'a'
                  ? { ...item, spaces: item.spaces.map(space => ({ ...space, name: 'renamed' })) }
                  : item,
              ),
          })
        }
      }
      return baseInvoke(request)
    })
    const requestPersistFlush = vi.fn()

    renderHook(() => useWorkspaceMountRepair({ enabled: true, requestPersistFlush }))

    await waitFor(() => expect(requestPersistFlush).toHaveBeenCalled())

    expect(listed).toEqual(['a', 'b'])
    const { workspaces } = useAppStore.getState()
    expect(workspaces.map(item => item.spaces[0].targetMountId)).toEqual(['mount-a', 'mount-b'])
    expect(workspaces[0].spaces[0].name).toBe('renamed')
  })
})

describe('useWorkspaceMountRepair under writes meanwhile', () => {
  let onFirstList: (() => void) | null = null
  let listed: string[] = []

  const edit = (change: (workspaces: WorkspaceState[]) => WorkspaceState[]): void =>
    useAppStore.setState({ workspaces: change(useAppStore.getState().workspaces) })
  const inWorkspace =
    (id: string, change: (item: WorkspaceState) => WorkspaceState) =>
    (workspaces: WorkspaceState[]): WorkspaceState[] =>
      workspaces.map(item => (item.id === id ? change(item) : item))
  const newSpace = (id: string, directoryPath: string, targetMountId: string | null = null) =>
    ({
      ...workspace('x').spaces[0],
      id,
      name: id,
      directoryPath,
      targetMountId,
    }) as WorkspaceSpaceState
  const mountOf = (projectId: string) => ({
    projectId,
    mounts: [
      {
        mountId: `mount-${projectId}`,
        projectId,
        endpointId: 'local',
        rootPath: `/tmp/${projectId}`,
        name: projectId,
      },
    ],
  })
  const install = (pingFails?: () => boolean): void => {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { platform: 'linux' },
        controlSurface: {
          invoke: vi.fn(async (request: { id: string; payload: { projectId?: string } | null }) => {
            if (request.id === 'system.ping' && pingFails?.()) {
              throw new Error('not ready')
            }
            if (request.id !== 'mount.list') {
              return null
            }
            const projectId = request.payload?.projectId as string
            listed.push(projectId)
            if (listed.length === 1 && onFirstList) {
              const change = onFirstList
              onFirstList = null
              change()
            }
            return mountOf(projectId)
          }),
        },
      },
    })
  }
  const settle = async (ms = 400): Promise<void> => {
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, ms))
    })
  }
  const spacesOf = (id: string) =>
    useAppStore
      .getState()
      .workspaces.find(item => item.id === id)!
      .spaces.map(space => [space.id, space.targetMountId, space.directoryPath])

  beforeEach(() => {
    listed = []
    onFirstList = null
    useAppStore.setState({ workspaces: [workspace('a'), workspace('b')], activeWorkspaceId: 'a' })
    install()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: originalApi,
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('repairs a Space added meanwhile, from the documents as they are then', async () => {
    onFirstList = () =>
      edit(
        inWorkspace('a', item => ({
          ...item,
          spaces: [...item.spaces, newSpace('added', '/tmp/a/new')],
        })),
      )
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(spacesOf('a')).toEqual([
      ['a-space', 'mount-a', '/tmp/a'],
      ['added', 'mount-a', '/tmp/a/new'],
    ])
  })

  it('repairs a Space whose directory changed meanwhile, and keeps the directory', async () => {
    onFirstList = () =>
      edit(
        inWorkspace('a', item => ({
          ...item,
          spaces: item.spaces.map(space => ({ ...space, directoryPath: '/tmp/a/sub' })),
        })),
      )
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(spacesOf('a')).toEqual([['a-space', 'mount-a', '/tmp/a/sub']])
  })

  it('does not run again when nothing was skipped', async () => {
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(listed).toEqual(['a', 'b'])
    // A later document write must not start another run either.
    act(() => edit(inWorkspace('a', item => ({ ...item, name: 'renamed' }))))
    await settle()
    expect(listed).toEqual(['a', 'b'])
  })

  it('does not loop when the run it repeats skips nothing', async () => {
    onFirstList = () =>
      edit(
        inWorkspace('a', item => ({
          ...item,
          spaces: [...item.spaces, newSpace('added', '/tmp/a')],
        })),
      )
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle(800)
    // The first run lists a and b; the one it asked for lists them once more, and stops.
    expect(listed).toEqual(['a', 'b', 'a', 'b'])
  })

  it('keeps a Space removed meanwhile removed', async () => {
    onFirstList = () =>
      edit(inWorkspace('a', item => ({ ...item, spaces: [newSpace('a-keep', '/tmp/a')] })))
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(spacesOf('a')).toEqual([['a-keep', 'mount-a', '/tmp/a']])
  })

  it('keeps a project removed meanwhile removed and repairs the others', async () => {
    onFirstList = () => edit(items => items.filter(item => item.id !== 'b'))
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(useAppStore.getState().workspaces.map(item => item.id)).toEqual(['a'])
    expect(spacesOf('a')).toEqual([['a-space', 'mount-a', '/tmp/a']])
  })

  it('repairs a project added meanwhile', async () => {
    onFirstList = () => edit(items => [...items, workspace('c')])
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    expect(
      useAppStore.getState().workspaces.map(item => [item.id, item.spaces[0].targetMountId]),
    ).toEqual([
      ['a', 'mount-a'],
      ['b', 'mount-b'],
      ['c', 'mount-c'],
    ])
  })

  it('keeps the mount the user chose meanwhile', async () => {
    onFirstList = () =>
      edit(
        inWorkspace('a', item => ({
          ...item,
          spaces: item.spaces.map(space => ({
            ...space,
            targetMountId: 'user-mount',
            directoryPath: '/tmp/a/sub',
          })),
        })),
      )
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle(800)
    expect(spacesOf('a')).toEqual([['a-space', 'user-mount', '/tmp/a/sub']])
    expect(listed).toEqual(['a', 'b'])
  })

  it('re-runs on a topology event', async () => {
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    act(() => {
      window.dispatchEvent(new Event('opencove:topology-changed'))
    })
    await settle()
    expect(listed).toEqual(['a', 'b', 'a', 'b'])
  })

  it('re-runs when a project is added after it finished', async () => {
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    act(() => edit(items => [...items, workspace('c')]))
    await settle()
    expect(spacesOf('c')).toEqual([['c-space', 'mount-c', '/tmp/c']])
  })

  it('retries on the next document write when the control surface was not ready in time', async () => {
    let ready = false
    install(() => !ready)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000)
    })
    expect(spacesOf('a')[0][1]).toBeNull()
    ready = true
    act(() => edit(inWorkspace('a', item => ({ ...item, name: 'renamed' }))))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(useAppStore.getState().workspaces.map(item => item.spaces[0].targetMountId)).toEqual([
      'mount-a',
      'mount-b',
    ])
  })

  it('retries on the next document write when the run threw', async () => {
    let poisoned = true
    const original = useAppStore.getState().workspaces
    useAppStore.setState({
      workspaces: original.map(item => ({
        ...item,
        get spaces(): WorkspaceSpaceState[] {
          if (poisoned) {
            throw new Error('boom')
          }
          return original.find(candidate => candidate.id === item.id)!.spaces
        },
      })) as WorkspaceState[],
    })
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await settle()
    poisoned = false
    act(() => edit(items => items.map(item => ({ ...item, name: `${item.name}!` }))))
    await settle(600)
    expect(useAppStore.getState().workspaces.map(item => item.spaces[0].targetMountId)).toEqual([
      'mount-a',
      'mount-b',
    ])
  })

  it('does not retry on a write that is not a document write', async () => {
    install(() => true)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000)
    })
    const calls = (): number =>
      vi.mocked(window.opencoveApi.controlSurface.invoke).mock.calls.length
    const callsBefore = calls()
    act(() => useAppStore.setState({ isProjectCreatorOpen: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(calls()).toBe(callsBefore)
  })

  it('drops its retry watch when it unmounts', async () => {
    const watches: Array<ReturnType<typeof vi.fn>> = []
    const subscribe = useAppStore.subscribe
    vi.spyOn(useAppStore, 'subscribe').mockImplementation(listener => {
      const stop = vi.fn(subscribe(listener))
      watches.push(stop)
      return stop
    })
    install(() => true)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const view = renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000)
    })
    expect(watches.length).toBeGreaterThan(0)
    view.unmount()
    expect(watches.every(stop => stop.mock.calls.length > 0)).toBe(true)
    vi.mocked(useAppStore.subscribe).mockRestore()
  })

  it('stops watching for a retry when it unmounts', async () => {
    install(() => true)
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const view = renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000)
    })
    const callsBefore = vi.mocked(window.opencoveApi.controlSurface.invoke).mock.calls.length
    view.unmount()
    act(() => edit(inWorkspace('a', item => ({ ...item, name: 'renamed' }))))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(vi.mocked(window.opencoveApi.controlSurface.invoke).mock.calls.length).toBe(callsBefore)
  })
})

// #888: the repair applies the one mount invariant of the domain resolver. A Space whose directory
// is outside its mount's root has no mount; it is never bound to the first mount instead.
describe('useWorkspaceMountRepair mount invariant', () => {
  type MountSpec = {
    mountId: string
    endpointId: string
    rootPath: string
    canonicalRootPath?: string
  }

  function seed(
    mounts: MountSpec[],
    spaces: Array<{ id: string; directoryPath: string; targetMountId: string | null }>,
    path?: string,
  ): void {
    const base = workspace('a')
    useAppStore.setState({
      workspaces: [
        {
          ...base,
          ...(path ? { path } : {}),
          spaces: spaces.map(space => ({ ...base.spaces[0], name: space.id, ...space })),
        } as WorkspaceState,
      ],
      activeWorkspaceId: 'a',
    })
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: {
        meta: { platform: 'linux' },
        controlSurface: {
          invoke: vi.fn(async (request: { id: string }) =>
            request.id === 'mount.list'
              ? {
                  projectId: 'a',
                  mounts: mounts.map(mount => ({ ...mount, projectId: 'a', name: mount.mountId })),
                }
              : null,
          ),
        },
      },
    })
  }

  const LOCAL: MountSpec = { mountId: 'mount-a', endpointId: 'local', rootPath: '/tmp/a' }

  const run = async (): Promise<Array<[string, string | null | undefined, string]>> => {
    renderHook(() => useWorkspaceMountRepair({ enabled: true }))
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 400))
    })
    return useAppStore
      .getState()
      .workspaces[0].spaces.map(space => [space.id, space.targetMountId, space.directoryPath])
  }

  afterEach(() => {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      writable: true,
      value: originalApi,
    })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })

  it('leaves a Space with no mount and a directory outside every mount without a mount', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '/elsewhere/dir', targetMountId: null }])
    expect(await run()).toEqual([['s', null, '/elsewhere/dir']])
  })

  it('clears a stale mount id when the directory is outside every mount', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '/elsewhere/dir', targetMountId: 'mount-gone' }])
    expect(await run()).toEqual([['s', null, '/elsewhere/dir']])
  })

  it('clears a valid mount id when the directory is outside that mount root', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '/elsewhere/dir', targetMountId: 'mount-a' }])
    expect(await run()).toEqual([['s', null, '/elsewhere/dir']])
  })

  it('keeps the mount of a remote-bound Space whose directory is outside the mount root', async () => {
    seed(
      [{ mountId: 'mount-w', endpointId: 'worker-1', rootPath: '/srv/project' }],
      [{ id: 's', directoryPath: '/srv/elsewhere', targetMountId: 'mount-w' }],
    )
    expect(await run()).toEqual([['s', 'mount-w', '/srv/elsewhere']])
  })

  // T6, #894: a Space whose directory differs from the mount root only in letter case is written
  // back once in the root's own spelling, through the repair's guarded write. Its binding stays.
  it.each([
    ['local', 'local'],
    ['remote', 'worker-1'],
  ])(
    'rebases a case-only directory on a %s mount and persists it once',
    async (_kind, endpointId) => {
      seed(
        [{ mountId: 'mount-w', endpointId, rootPath: 'C:\\Repo' }],
        [{ id: 's', directoryPath: 'C:\\repo\\sub', targetMountId: 'mount-w' }],
      )
      let writes = 0
      const unsubscribe = useAppStore.subscribe(() => {
        writes += 1
      })
      expect(await run()).toEqual([['s', 'mount-w', 'C:\\Repo\\sub']])
      unsubscribe()
      expect(writes).toBe(1)
    },
  )

  it('writes nothing for a directory that matches the mount root exactly', async () => {
    seed(
      [{ mountId: 'mount-w', endpointId: 'worker-1', rootPath: 'C:\\Repo' }],
      [{ id: 's', directoryPath: 'c:\\Repo\\sub', targetMountId: 'mount-w' }],
    )
    let writes = 0
    const unsubscribe = useAppStore.subscribe(() => {
      writes += 1
    })
    expect(await run()).toEqual([['s', 'mount-w', 'c:\\Repo\\sub']])
    unsubscribe()
    expect(writes).toBe(0)
  })

  it('leaves a Space inside its mount root as it is, and binds an unbound one to the best mount', async () => {
    seed(
      [LOCAL, { mountId: 'mount-inner', endpointId: 'local', rootPath: '/tmp/a/inner' }],
      [
        { id: 'inside', directoryPath: '/tmp/a/sub', targetMountId: 'mount-a' },
        { id: 'unbound', directoryPath: '/tmp/a/inner/deep', targetMountId: null },
      ],
    )
    expect(await run()).toEqual([
      ['inside', 'mount-a', '/tmp/a/sub'],
      ['unbound', 'mount-inner', '/tmp/a/inner/deep'],
    ])
  })

  // #995: a worktree Space made before the canvas knew the root's real path. A local one stays: its
  // worktree is listed and archived by the real path.
  it('writes a remote directory that names the root by its real path the way the mount is written', async () => {
    const symlinked = { rootPath: '/tmp/a', canonicalRootPath: '/data/a' }
    seed(
      [
        { mountId: 'mount-remote', endpointId: 'worker-1', ...symlinked },
        { mountId: 'mount-local', endpointId: 'local', ...symlinked },
      ],
      [
        { id: 'remote', directoryPath: '/data/a/worktrees/x', targetMountId: 'mount-remote' },
        { id: 'outside', directoryPath: '/data/a2', targetMountId: 'mount-remote' },
        { id: 'local', directoryPath: '/data/a/worktrees/x', targetMountId: null },
      ],
    )
    expect(await run()).toEqual([
      ['remote', 'mount-remote', '/tmp/a/worktrees/x'],
      ['outside', 'mount-remote', '/data/a2'],
      ['local', null, '/data/a/worktrees/x'],
    ])
  })

  it('gives a Space with no directory the first mount and its root', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '', targetMountId: null }])
    expect(await run()).toEqual([['s', 'mount-a', '/tmp/a']])
  })

  // A project that is not allocated yet has a placeholder path; a Space still at that path takes the
  // first mount's real root, a Space elsewhere keeps its directory.
  it('gives a Space at the placeholder project path the mount root as its directory', async () => {
    seed(
      [{ mountId: 'mount-a', endpointId: 'local', rootPath: '/real/root' }],
      [{ id: 's', directoryPath: '/tmp/projects/a', targetMountId: null }],
      '/tmp/projects/a',
    )
    expect(await run()).toEqual([['s', 'mount-a', '/real/root']])
  })

  it('keeps the directory of a Space that is not at the placeholder project path', async () => {
    seed(
      [{ mountId: 'mount-a', endpointId: 'local', rootPath: '/real/root' }],
      [{ id: 's', directoryPath: '/real/root/sub', targetMountId: null }],
      '/tmp/projects/a',
    )
    expect(await run()).toEqual([['s', 'mount-a', '/real/root/sub']])
  })

  it('leaves a Space with no directory and a valid mount as it is', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '', targetMountId: 'mount-a' }])
    expect(await run()).toEqual([['s', 'mount-a', '']])
  })

  it('writes the documents once, and then no more once the run has settled', async () => {
    seed([LOCAL], [{ id: 's', directoryPath: '/elsewhere/dir', targetMountId: 'mount-a' }])
    let writes = 0
    const unsubscribe = useAppStore.subscribe(() => {
      writes += 1
    })
    await run()
    expect(writes).toBe(1)
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 600))
    })
    unsubscribe()
    expect(writes).toBe(1)
  })
})
