import { act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '../../../src/app/renderer/i18n'
import type { MountDto } from '@shared/contracts/dto'
import { createAppError } from '../../../src/shared/errors/appError'
import { createTerminalNodeAtFlowPosition } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions.paneNodeCreation'
import { resolveSpaceMountLaunchContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/spaceMountLaunchContext'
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

describe('resolveSpaceMountLaunchContext', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps a Space that was renamed in the store while mount.list was pending', async () => {
    const target = spaceOf('space-1')
    const other = spaceOf('space-2', { name: 'Docs', targetMountId: null })
    const harness = createCanvasDocumentHarness({ spaces: [target, other] })
    const commitSpaceRepair = lifecycleCommitter(harness)
    const { resolveMounts } = stubControlSurface()

    const pending = resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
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
    expect(resolved.mountId).toBe('mount-1')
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

        const pending = resolveSpaceMountLaunchContext({
          workspaceId: WORKSPACE_ID,
          workspacePath: ROOT,
          space: target,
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
        expect(resolved.mountId).toBe('mount-1')
      },
    )
  })

  it('writes nothing and does not flush when the Space needs no repair', async () => {
    const target = spaceOf('space-1', { targetMountId: 'mount-1' })
    const harness = createCanvasDocumentHarness({ spaces: [target] })
    const commitSpaceRepair = vi.fn(lifecycleCommitter(harness))
    const { resolveMounts } = stubControlSurface()
    resolveMounts()

    const resolved = await resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
      commitSpaceRepair,
    })

    expect(commitSpaceRepair).not.toHaveBeenCalled()
    expect(harness.notifications).not.toHaveBeenCalled()
    expect(harness.flush).not.toHaveBeenCalled()
    expect(resolved.space).toBe(target)
  })

  // #888: terminals and agents keep clearing a remote binding; only a caller that opts in keeps it.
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

    // #888: terminals and agents keep a remote binding; #892 makes that the default for every
    // caller, so a launch never clears it and runs locally.
    it('keeps the binding and writes nothing for a remote Space outside its mount root', async () => {
      stubRemoteMounts()
      const commitSpaceRepair = vi.fn()
      const resolved = await resolveSpaceMountLaunchContext({
        workspaceId: WORKSPACE_ID,
        workspacePath: '/srv/project',
        space: outside,
        commitSpaceRepair,
      })
      expect(resolved.mountId).toBe('mount-w')
      expect(resolved.workingDirectory).toBe('/srv/elsewhere')
      expect(commitSpaceRepair).not.toHaveBeenCalled()
    })
  })

  it('says whether the mounts were listed, so a caller can tell no mount from no answer', async () => {
    window.opencoveApi = {
      controlSurface: { invoke: vi.fn(async () => ({ projectId: WORKSPACE_ID, mounts: [mount] })) },
    } as unknown as typeof window.opencoveApi
    const listed = await resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: spaceOf('space-1', { targetMountId: 'mount-1' }),
    })
    expect(listed.mountsListed).toBe(true)

    window.opencoveApi = {} as unknown as typeof window.opencoveApi
    const unlisted = await resolveSpaceMountLaunchContext({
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

    await resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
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

    const pending = resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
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
    expect(resolved.mountId).toBe('mount-1')
  })

  it('writes nothing without a committer and returns the Space with the repair applied', async () => {
    const target = spaceOf('space-1')
    const harness = createCanvasDocumentHarness({ spaces: [target] })
    const { resolveMounts } = stubControlSurface()
    resolveMounts()

    const resolved = await resolveSpaceMountLaunchContext({
      workspaceId: WORKSPACE_ID,
      workspacePath: ROOT,
      space: target,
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
    options: {
      onShowMessage?: (message: string, level: 'info' | 'warning' | 'error') => void
    } = {},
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
      onShowMessage: options.onShowMessage,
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

  // #892: a terminal in a remote Space outside its mount root never clears the binding to run
  // locally. The spawn fails at the mount fence, and the launch says so with no retry.
  it('fails a remote Space outside its mount root with the specific message, and keeps the binding', async () => {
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
    window.opencoveApi = {
      controlSurface: {
        invoke: vi.fn(async (request: { id: string }) => {
          if (request.id === 'mount.list') {
            return { projectId: WORKSPACE_ID, mounts: [remoteMount] }
          }
          throw createAppError('common.invalid_input', { params: { reason: 'outside_mount' } })
        }),
      },
    } as unknown as typeof window.opencoveApi
    const onShowMessage = vi.fn()

    const launched = await launchOnPane(harness, [outside], { onShowMessage })

    expect(launched).toBeNull()
    expect(onShowMessage).toHaveBeenCalledTimes(1)
    expect(onShowMessage).toHaveBeenCalledWith(
      translate('messages.terminalLaunchFailed', {
        message: translate('messages.spaceDirectoryOutsideWorkerMount'),
      }),
      'error',
    )
    // No node was created, and the binding was not cleared.
    expect(harness.readStoreDocument().nodes).toEqual([])
    expect(harness.readStoreDocument().spaces).toEqual([outside])
    expect(harness.notifications).not.toHaveBeenCalled()
  })
})
