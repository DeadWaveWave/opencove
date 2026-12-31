// @vitest-environment happy-dom
import { act } from '@testing-library/react'
import { translate } from '@app/renderer/i18n'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MountDto } from '@shared/contracts/dto'
import { createTerminalNodeAtFlowPosition } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions.paneNodeCreation'
import {
  resolveSpaceMountBinding,
  resolveWindowLaunchLocation,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/spaceMountLaunchContext'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderCanvasDocumentCommands,
  renderCanvasDocumentReader,
  renderCanvasNodeStore,
  type CanvasDocumentHarness,
} from '../../support/canvasDocumentHarness'
import {
  createdTerminalForDocument,
  replaceSpacesInStore,
} from '../../support/workspaceCanvasStoreHarness'

// A launch repairs the mount of its target Space after `mount.list` answers. The repair is written
// as a recipe over the Spaces the store holds when it runs, so a Space that changed during the
// await survives it (#702).

const WORKSPACE_ID = 'workspace-1'
const ROOT = '/repo'
const WORKTREE = '/repo/worktrees/feature-a'

const mount: MountDto = {
  mountId: 'mount-1',
  projectId: WORKSPACE_ID,
  name: 'Primary',
  sortOrder: 0,
  endpointId: 'local',
  targetId: 'target-1',
  rootPath: ROOT,
  rootUri: `file://${ROOT}`,
  createdAt: '2026-05-10T00:00:00.000Z',
  updatedAt: '2026-05-10T00:00:00.000Z',
}

function spaceOf(id: string, overrides: Partial<WorkspaceSpaceState> = {}): WorkspaceSpaceState {
  return {
    id,
    name: id,
    directoryPath: WORKTREE,
    targetMountId: 'mount-stale',
    labelColor: null,
    nodeIds: [],
    rect: { x: 0, y: 0, width: 1200, height: 800 },
    ...overrides,
  }
}

// `mount.list` answers when the test says so; any other request is a spawn.
function stubControlSurface(): { resolveMounts: () => void; invoke: ReturnType<typeof vi.fn> } {
  let resolveMounts!: () => void
  const mountsAnswer = new Promise<{ projectId: string; mounts: MountDto[] }>(resolve => {
    resolveMounts = () => resolve({ projectId: WORKSPACE_ID, mounts: [mount] })
  })
  const invoke = vi.fn(async (request: { id: string }) =>
    request.id === 'mount.list'
      ? await mountsAnswer
      : { sessionId: 'session-1', profileId: null, runtimeKind: 'posix' as const },
  )
  window.opencoveApi = { controlSurface: { invoke } } as unknown as typeof window.opencoveApi
  return { resolveMounts, invoke }
}

// The committer of the lifecycle path.
function lifecycleCommitter(harness: CanvasDocumentHarness) {
  const commands = renderCanvasDocumentCommands(harness.workspaceId)
  return (recipe: Parameters<typeof commands.updateSpaces>[0]) =>
    commands.updateSpaces(recipe, { flush: true })
}

describe('resolveWindowLaunchLocation', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps a Space that was renamed in the store while mount.list was pending', async () => {
    const target = spaceOf('space-1')
    const other = spaceOf('space-2', { name: 'Docs', targetMountId: null })
    const harness = createCanvasDocumentHarness({ spaces: [target, other] })
    const commitSpaceRepair = lifecycleCommitter(harness)
    const { resolveMounts } = stubControlSurface()

    const pending = resolveWindowLaunchLocation({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      previousRun: null,
      commitSpaceRepair,
    })
    act(() => {
      replaceSpacesInStore(WORKSPACE_ID, [
        { ...target, name: 'Renamed target' },
        { ...other, name: 'Renamed other' },
      ])
    })
    harness.notifications.mockClear()
    resolveMounts()
    const resolved = await pending

    expect(harness.readStoreDocument().spaces).toEqual([
      { ...target, name: 'Renamed target', targetMountId: 'mount-1', directoryPath: WORKTREE },
      { ...other, name: 'Renamed other' },
    ])
    expect(harness.notifications).toHaveBeenCalledTimes(1)
    expect(resolved.space).toEqual({
      ...target,
      name: 'Renamed target',
      targetMountId: 'mount-1',
      directoryPath: WORKTREE,
    })
    expect(resolved.mount?.mountId).toBe('mount-1')
    expect(resolved.workingDirectory).toBe(WORKTREE)
  })

  // The repair was computed from the Space as it was before `mount.list` answered. It writes only
  // if the stored Space still has those values, or it would put an old directory over a new one.
  describe('a Space whose directory or mount changed while mount.list was pending', () => {
    const NEWER = '/repo/newer'

    it.each([
      ['directory', { directoryPath: NEWER }],
      ['mount id', { targetMountId: 'mount-other' }],
    ])(
      'does not overwrite a changed %s, and still returns the repaired Space',
      async (_name, change) => {
        const target = spaceOf('space-1')
        const harness = createCanvasDocumentHarness({ spaces: [target] })
        const commitSpaceRepair = lifecycleCommitter(harness)
        const { resolveMounts } = stubControlSurface()

        const pending = resolveWindowLaunchLocation({
          workspaceId: WORKSPACE_ID,
          workspacePath: ROOT,
          space: target,
          previousRun: null,
          commitSpaceRepair,
        })
        act(() => {
          replaceSpacesInStore(WORKSPACE_ID, [{ ...target, ...change }])
        })
        resolveMounts()
        const resolved = await pending

        expect(harness.readStoreDocument().spaces).toEqual([{ ...target, ...change }])
        expect(resolved.space).toEqual({
          ...target,
          targetMountId: 'mount-1',
          directoryPath: WORKTREE,
        })
        expect(resolved.mount?.mountId).toBe('mount-1')
      },
    )
  })

  it('writes nothing and does not flush when the Space needs no repair', async () => {
    const target = spaceOf('space-1', { targetMountId: 'mount-1' })
    const harness = createCanvasDocumentHarness({ spaces: [target] })
    const commitSpaceRepair = vi.fn(lifecycleCommitter(harness))
    const { resolveMounts } = stubControlSurface()
    resolveMounts()

    const resolved = await resolveWindowLaunchLocation({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      previousRun: null,
      commitSpaceRepair,
    })

    expect(commitSpaceRepair).not.toHaveBeenCalled()
    expect(harness.notifications).not.toHaveBeenCalled()
    expect(harness.flush).not.toHaveBeenCalled()
    expect(resolved.space).toBe(target)
  })

  // #892: a launch never changes a remote binding and never turns it into a local launch.
  describe('a remote-bound Space whose directory is outside the mount root', () => {
    const remoteMount: MountDto = {
      ...mount,
      mountId: 'mount-w',
      endpointId: 'worker-1',
      rootPath: '/srv/project',
      rootUri: 'file:///srv/project',
    }
    const outside = spaceOf('space-1', {
      targetMountId: 'mount-w',
      directoryPath: '/srv/elsewhere',
    })

    function stubRemoteMounts(): void {
      window.opencoveApi = {
        controlSurface: {
          invoke: vi.fn(async () => ({ projectId: WORKSPACE_ID, mounts: [remoteMount] })),
        },
      } as unknown as typeof window.opencoveApi
    }

    it('refuses the launch, keeps the binding and writes nothing', async () => {
      stubRemoteMounts()
      const commitSpaceRepair = vi.fn()
      const project = { workspaceId: WORKSPACE_ID, workspacePath: '/srv/project' }
      await expect(
        resolveWindowLaunchLocation({
          ...project,
          space: outside,
          previousRun: null,
          commitSpaceRepair,
        }),
      ).rejects.toMatchObject({ details: { reason: 'space_outside_worker_mount' } })
      // Its files are still read through the mount.
      await expect(
        resolveSpaceMountBinding({ ...project, space: outside, commitSpaceRepair }),
      ).resolves.toEqual({ space: outside, mount: remoteMount, mountsListed: true })
      expect(commitSpaceRepair).not.toHaveBeenCalled()
    })

    it('clears a local binding as before', async () => {
      window.opencoveApi = {
        controlSurface: {
          invoke: vi.fn(async () => ({
            projectId: WORKSPACE_ID,
            mounts: [{ ...remoteMount, endpointId: 'local' }],
          })),
        },
      } as unknown as typeof window.opencoveApi
      const commitSpaceRepair = vi.fn()
      const resolved = await resolveWindowLaunchLocation({
        workspaceId: WORKSPACE_ID,
        workspacePath: '/srv/project',
        space: outside,
        previousRun: null,
        commitSpaceRepair,
      })
      expect(resolved.mount).toBeNull()
      expect(resolved.workingDirectory).toBe('/srv/elsewhere')
      expect(commitSpaceRepair).toHaveBeenCalledTimes(1)
    })
  })

  it('says whether the mounts were listed, so a caller can tell no mount from no answer', async () => {
    window.opencoveApi = {
      controlSurface: { invoke: vi.fn(async () => ({ projectId: WORKSPACE_ID, mounts: [mount] })) },
    } as unknown as typeof window.opencoveApi
    const listed = await resolveSpaceMountBinding({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: spaceOf('space-1', { targetMountId: 'mount-1' }),
    })
    expect(listed.mountsListed).toBe(true)

    window.opencoveApi = {} as unknown as typeof window.opencoveApi
    const unlisted = await resolveSpaceMountBinding({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: spaceOf('space-1', { targetMountId: 'mount-1' }),
    })
    expect(unlisted.mountsListed).toBe(false)
  })

  it('hands one recipe to the committer per repair, and the lifecycle committer flushes once', async () => {
    const target = spaceOf('space-1')
    const harness = createCanvasDocumentHarness({ spaces: [target] })
    const commitSpaceRepair = vi.fn(lifecycleCommitter(harness))
    const { resolveMounts } = stubControlSurface()
    resolveMounts()

    await resolveWindowLaunchLocation({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      previousRun: null,
      commitSpaceRepair,
    })

    expect(commitSpaceRepair).toHaveBeenCalledTimes(1)
    expect(commitSpaceRepair).toHaveBeenCalledWith(expect.any(Function))
    expect(harness.notifications).toHaveBeenCalledTimes(1)
    expect(harness.flush).toHaveBeenCalledTimes(1)
  })

  it('does not write back a Space that was deleted while mount.list was pending, and returns it repaired', async () => {
    const target = spaceOf('space-1')
    const other = spaceOf('space-2', { name: 'Docs' })
    const harness = createCanvasDocumentHarness({ spaces: [target, other] })
    const commitSpaceRepair = lifecycleCommitter(harness)
    const { resolveMounts } = stubControlSurface()

    const pending = resolveWindowLaunchLocation({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      previousRun: null,
      commitSpaceRepair,
    })
    act(() => {
      replaceSpacesInStore(WORKSPACE_ID, [other])
    })
    harness.notifications.mockClear()
    resolveMounts()
    const resolved = await pending

    expect(harness.readStoreDocument().spaces).toEqual([other])
    expect(harness.notifications).not.toHaveBeenCalled()
    expect(resolved.space).toEqual({
      ...target,
      targetMountId: 'mount-1',
      directoryPath: WORKTREE,
    })
    expect(resolved.mount?.mountId).toBe('mount-1')
  })

  it('writes nothing without a committer and returns the Space with the repair applied', async () => {
    const target = spaceOf('space-1')
    const harness = createCanvasDocumentHarness({ spaces: [target] })
    const { resolveMounts } = stubControlSurface()
    resolveMounts()

    const resolved = await resolveWindowLaunchLocation({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      previousRun: null,
    })

    expect(harness.notifications).not.toHaveBeenCalled()
    expect(harness.flush).not.toHaveBeenCalled()
    expect(harness.readStoreDocument().spaces).toEqual([target])
    expect(resolved.space).toEqual({ ...target, targetMountId: 'mount-1', directoryPath: WORKTREE })
  })
})

describe('the mount repair of a terminal created from the pane', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001')
  })

  // The launch writes the store twice at most: the repair after `mount.list`, and the push-away
  // that assigns the created node to its Space.
  function launchOnPane(
    harness: CanvasDocumentHarness,
    persistedSpaces: WorkspaceSpaceState[],
    onShowMessage?: (message: string, kind: 'error' | 'warning' | 'info') => void,
  ) {
    const readDocument = renderCanvasDocumentReader(harness.workspaceId)
    const updateSpaces = renderCanvasDocumentCommands(harness.workspaceId).updateSpaces
    const updateCanvasDocument =
      renderCanvasNodeStore(harness).result.current.writer.updateCanvasDocument
    ;(window.opencoveApi as unknown as Record<string, unknown>).persistence = {
      readAppState: vi.fn(async () => ({
        state: {
          activeWorkspaceId: WORKSPACE_ID,
          workspaces: [
            {
              id: WORKSPACE_ID,
              path: ROOT,
              activeSpaceId: 'space-1',
              spaces: persistedSpaces,
            },
          ],
        },
        recovery: null,
      })),
    }
    ;(window.opencoveApi as unknown as Record<string, unknown>).pty = { spawn: vi.fn() }
    return createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: WORKSPACE_ID,
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      workspacePath: ROOT,
      readDocument,
      updateCanvasDocument,
      updateSpaces,
      onShowMessage,
      createNodeForSession: vi.fn(
        async () => ({ id: '00000000-0000-4000-8000-000000000001' }) as never,
      ),
    } as Parameters<typeof createTerminalNodeAtFlowPosition>[0])
  }

  it('adds a target that only the persisted snapshot holds, with the repair, and does not flush', async () => {
    const local = spaceOf('space-local', {
      targetMountId: null,
      directoryPath: '/repo/scratch',
      rect: { x: 1400, y: 0, width: 800, height: 600 },
    })
    const persistedTarget = spaceOf('space-1')
    const persistedOther = spaceOf('space-2', {
      directoryPath: '/repo/docs',
      rect: { x: 2300, y: 0, width: 800, height: 600 },
    })
    const harness = createCanvasDocumentHarness({
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
      spaces: [local],
    })
    stubControlSurface().resolveMounts()
    ;(window.opencoveApi.controlSurface.invoke as ReturnType<typeof vi.fn>).mockClear()

    await launchOnPane(harness, [persistedTarget, persistedOther])

    expect(harness.readStoreDocument().spaces).toEqual([
      local,
      {
        ...persistedTarget,
        targetMountId: 'mount-1',
        directoryPath: WORKTREE,
        nodeIds: ['00000000-0000-4000-8000-000000000001'],
      },
      persistedOther,
    ])
    // The repair, then the push-away.
    expect(harness.notifications).toHaveBeenCalledTimes(2)
    expect(harness.flush).not.toHaveBeenCalled()
  })

  it('keeps a Space that was renamed in the store while mount.list was pending', async () => {
    const target = spaceOf('space-1')
    const other = spaceOf('space-2', {
      name: 'Docs',
      rect: { x: 2300, y: 0, width: 800, height: 600 },
    })
    const harness = createCanvasDocumentHarness({
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
      spaces: [target, other],
    })
    const { resolveMounts } = stubControlSurface()

    const launched = launchOnPane(harness, [target, other])
    await vi.waitFor(() =>
      expect(window.opencoveApi.controlSurface.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'mount.list' }),
      ),
    )
    act(() => {
      replaceSpacesInStore(WORKSPACE_ID, [target, { ...other, name: 'Renamed other' }])
    })
    harness.notifications.mockClear()
    resolveMounts()
    await launched

    expect(harness.readStoreDocument().spaces).toEqual([
      {
        ...target,
        targetMountId: 'mount-1',
        directoryPath: WORKTREE,
        nodeIds: ['00000000-0000-4000-8000-000000000001'],
      },
      { ...other, name: 'Renamed other' },
    ])
    // The repair, then the push-away.
    expect(harness.notifications).toHaveBeenCalledTimes(2)
    expect(harness.flush).not.toHaveBeenCalled()
  })

  // The repair writes nothing for a Space that is gone, but the launch goes on in the repaired
  // mount; the node assignment that follows puts the Space back from the Space it was handed, so
  // that Space must carry the repair.
  it('hands the node assignment the repaired Space when the target was deleted while mount.list was pending', async () => {
    const target = spaceOf('space-1')
    const other = spaceOf('space-2', {
      name: 'Docs',
      rect: { x: 2300, y: 0, width: 800, height: 600 },
    })
    const harness = createCanvasDocumentHarness({
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
      spaces: [target, other],
    })
    const { resolveMounts } = stubControlSurface()

    const launched = launchOnPane(harness, [other])
    await vi.waitFor(() =>
      expect(window.opencoveApi.controlSurface.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'mount.list' }),
      ),
    )
    act(() => {
      replaceSpacesInStore(WORKSPACE_ID, [other])
    })
    resolveMounts()
    await launched

    const restored = harness.readStoreDocument().spaces.find(item => item.id === 'space-1')
    expect(restored).toMatchObject({
      targetMountId: 'mount-1',
      directoryPath: WORKTREE,
      nodeIds: ['00000000-0000-4000-8000-000000000001'],
    })
  })

  it('does not overwrite a directory that changed while mount.list was pending, and still launches in the repaired mount', async () => {
    const target = spaceOf('space-1')
    const harness = createCanvasDocumentHarness({
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
      spaces: [target],
    })
    const { resolveMounts } = stubControlSurface()

    const launched = launchOnPane(harness, [target])
    await vi.waitFor(() =>
      expect(window.opencoveApi.controlSurface.invoke).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'mount.list' }),
      ),
    )
    act(() => {
      replaceSpacesInStore(WORKSPACE_ID, [{ ...target, directoryPath: '/repo/newer' }])
    })
    resolveMounts()
    await launched

    const stored = harness.readStoreDocument().spaces.find(item => item.id === 'space-1')
    expect(stored?.directoryPath).toBe('/repo/newer')
    expect(stored?.targetMountId).toBe('mount-stale')
  })

  it('writes nothing when the Space needs no repair', async () => {
    const target = spaceOf('space-1', { targetMountId: 'mount-1' })
    const harness = createCanvasDocumentHarness({
      nodes: [createdTerminalForDocument('00000000-0000-4000-8000-000000000001')],
      spaces: [target],
    })
    stubControlSurface().resolveMounts()

    await launchOnPane(harness, [target])

    // No repair: the push-away is the only write.
    expect(harness.notifications).toHaveBeenCalledTimes(1)
    expect(harness.flush).not.toHaveBeenCalled()
  })
})

describe('a terminal created from the pane in a remote Space outside its Worker mount', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000002')
  })

  it('shows why, starts nothing locally and keeps the binding', async () => {
    const remoteMount: MountDto = {
      ...mount,
      mountId: 'mount-w',
      endpointId: 'worker-1',
      rootPath: '/srv/project',
      rootUri: 'file:///srv/project',
    }
    const outside = spaceOf('space-1', {
      targetMountId: 'mount-w',
      directoryPath: '/srv/elsewhere',
    })
    const harness = createCanvasDocumentHarness({ spaces: [outside] })
    const invoke = vi.fn(async (request: { id: string }) =>
      request.id === 'mount.list'
        ? { projectId: WORKSPACE_ID, mounts: [remoteMount] }
        : { sessionId: 'session-1', profileId: null, runtimeKind: 'posix' as const },
    )
    const spawn = vi.fn()
    window.opencoveApi = {
      controlSurface: { invoke },
      pty: { spawn },
      persistence: {
        readAppState: vi.fn(async () => ({
          state: {
            activeWorkspaceId: WORKSPACE_ID,
            workspaces: [
              {
                id: WORKSPACE_ID,
                path: '/srv/project',
                activeSpaceId: 'space-1',
                spaces: [outside],
              },
            ],
          },
          recovery: null,
        })),
      },
    } as unknown as typeof window.opencoveApi
    const onShowMessage = vi.fn()
    const createNodeForSession = vi.fn()

    const created = await createTerminalNodeAtFlowPosition({
      anchor: { x: 320, y: 180 },
      workspaceId: WORKSPACE_ID,
      defaultTerminalProfileId: null,
      standardWindowSizeBucket: 'regular',
      workspacePath: '/srv/project',
      readDocument: renderCanvasDocumentReader(harness.workspaceId),
      updateCanvasDocument:
        renderCanvasNodeStore(harness).result.current.writer.updateCanvasDocument,
      updateSpaces: renderCanvasDocumentCommands(harness.workspaceId).updateSpaces,
      onShowMessage,
      createNodeForSession,
    } as Parameters<typeof createTerminalNodeAtFlowPosition>[0])

    expect(created).toBeNull()
    expect(onShowMessage).toHaveBeenCalledTimes(1)
    expect(onShowMessage).toHaveBeenCalledWith(
      translate('messages.spaceOutsideWorkerMount'),
      'error',
    )
    expect(spawn).not.toHaveBeenCalled()
    expect(invoke.mock.calls.map(([request]) => request.id)).toEqual(['mount.list'])
    expect(createNodeForSession).not.toHaveBeenCalled()
    expect(harness.readStoreDocument().spaces).toEqual([outside])
  })
})
