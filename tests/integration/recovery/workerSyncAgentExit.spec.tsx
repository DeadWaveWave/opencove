import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkerSyncStateUpdates } from '../../../src/app/renderer/shell/hooks/useWorkerSyncStateUpdates'
import { toShellWorkspaceState } from '../../../src/app/renderer/shell/hooks/useHydrateAppState.helpers'
import { ensurePersistedWorkspace } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/ensure'
import { toPersistedState } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/toPersistedState'
import { markPersistedStateAsSynced } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/write'
import {
  schedulePersistedStateWrite,
  flushScheduledPersistedStateWriteAsync,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/schedule'
import type { PersistedAppState } from '../../../src/contexts/workspace/presentation/renderer/types'
import type { SyncEventPayload } from '../../../src/shared/contracts/dto'
import { mergePersistedAppStates } from '../../../src/shared/sync/mergePersistedAppStates'
import { normalizePersistedAppStateForMerge } from '../../../src/shared/sync/normalizePersistedAppStateForMerge'
import { normalizeAgentSettings } from '../../../src/contexts/settings/domain/agentSettings'

const original = useAppStore.getState(),
  api = window.opencoveApi
let hook: ReturnType<typeof renderHook> | undefined
afterEach(async () => {
  hook?.unmount()
  hook = undefined
  await flushScheduledPersistedStateWriteAsync()
  useAppStore.setState(original, true)
  Object.defineProperty(window, 'opencoveApi', { configurable: true, value: api })
  vi.restoreAllMocks()
})

const ENDED_AT = '2026-11-29T10:00:00.000Z'

type Phase = 'plain' | 'recovery-issue' | 'publishing-new-session'

/**
 * The Worker records the exit of the bound session in the durable state while the renderer still
 * holds the agent as running. The renderer then saves an unrelated local change.
 */
async function run(phase: Phase, recordedStatus: 'exited' | 'failed' = 'failed') {
  const workspace = toShellWorkspaceState(
    ensurePersistedWorkspace({
      id: 'project',
      name: 'Project',
      path: '/repo',
      spaces: [],
      activeSpaceId: null,
      nodes: [
        {
          id: 'agent',
          kind: 'agent',
          sessionId: 'runtime',
          status: 'running',
          title: 'Agent',
          position: { x: 0, y: 0 },
          width: 500,
          height: 400,
          agent: { provider: 'codex', taskId: null, executionDirectory: '/repo' },
        },
      ],
    })!,
  )
  const data = workspace.nodes[0].data
  if (phase === 'recovery-issue') {
    data.recoveryIssue = 'codex_writer_locked'
  }
  if (phase === 'publishing-new-session') {
    data.sessionId = 'new-runtime'
    data.runtimeSessionBinding = { phase: 'publishing', sessionId: 'new-runtime' }
  }
  useAppStore.setState({ workspaces: [workspace], activeWorkspaceId: 'project' })
  const produce = () => {
    const s = useAppStore.getState()
    return toPersistedState(s.workspaces, s.activeWorkspaceId, s.agentSettings)
  }
  let durable = produce(),
    revision = 1
  // The durable agent is bound to the session that exits, whatever the renderer shows locally.
  durable.workspaces[0].nodes[0].sessionId = 'runtime'
  durable.workspaces[0].nodes[0].status = 'running'
  const snapshots = new Map([[revision, structuredClone(durable)]])
  let emit!: (event: SyncEventPayload) => void
  const save = vi.fn(
    async ({ state, baseRevision }: { state: PersistedAppState; baseRevision: number }) => {
      const normalize = (s: PersistedAppState) =>
        normalizePersistedAppStateForMerge(s, normalizeAgentSettings)!
      durable = mergePersistedAppStates(
        normalize(durable),
        normalize(state),
        normalize(snapshots.get(baseRevision)!),
      ) as PersistedAppState
      snapshots.set(++revision, structuredClone(durable))
      return { ok: true, level: 'full', bytes: 1, revision, merged: true }
    },
  )
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      controlSurface: { invoke: vi.fn(async () => undefined) },
      persistence: {
        readAppState: vi.fn(async () => ({
          state: structuredClone(durable),
          revision,
          recovery: null,
        })),
        writeAppState: save,
      },
      sync: {
        onStateUpdated: (listener: typeof emit) => {
          emit = listener
          return vi.fn()
        },
      },
    },
  })
  markPersistedStateAsSynced(durable, revision)
  hook = renderHook(() => useWorkerSyncStateUpdates({ enabled: true }))
  await waitFor(() => expect(useAppStore.getState().workspaces[0].nodes).toHaveLength(1))

  const workerRecordsExit = (options: { emit?: boolean } = {}) => {
    const node = durable.workspaces[0].nodes[0]
    node.status = recordedStatus
    node.exitCode = recordedStatus === 'failed' ? 2 : 0
    node.endedAt = ENDED_AT
    snapshots.set(++revision, structuredClone(durable))
    if (options.emit !== false) {
      emit({ type: 'app_state.updated', operationId: 'agent.exit', revision })
    }
  }
  const rendererSave = async (position: { x: number; y: number }) => {
    await act(async () => {
      useAppStore.setState(state => ({
        workspaces: state.workspaces.map(w => ({
          ...w,
          nodes: w.nodes.map(n => ({ ...n, position })),
        })),
      }))
      schedulePersistedStateWrite(produce)
      expect(await flushScheduledPersistedStateWriteAsync()).toBe(true)
    })
    await waitFor(() => expect(durable.workspaces[0].nodes[0].position).toEqual(position))
  }
  const rendererRelaunchesAndSaves = async () => {
    // The renderer launched a new session; it has not seen the Worker's record of the old exit.
    await act(async () => {
      useAppStore.setState(state => ({
        workspaces: state.workspaces.map(w => ({
          ...w,
          nodes: w.nodes.map(n => ({
            ...n,
            data: { ...n.data, sessionId: 'relaunched-runtime', status: 'standby' as const },
          })),
        })),
      }))
      schedulePersistedStateWrite(produce)
      expect(await flushScheduledPersistedStateWriteAsync()).toBe(true)
    })
    await waitFor(() => expect(durable.workspaces[0].nodes[0].sessionId).toBe('relaunched-runtime'))
  }
  const shown = () => useAppStore.getState().workspaces[0].nodes[0].data
  return {
    workerRecordsExit,
    rendererRelaunchesAndSaves,
    rendererSave,
    shown,
    durableNode: () => durable.workspaces[0].nodes[0],
  }
}

it('keeps the Worker-recorded exit through a renderer save that moves the node', async () => {
  const t = await run('plain')
  await act(async () => t.workerRecordsExit())
  await waitFor(() => expect(t.shown().status).toBe('failed'))
  await t.rendererSave({ x: 40, y: 40 })
  expect(t.durableNode()).toMatchObject({ status: 'failed', exitCode: 2, endedAt: ENDED_AT })
  expect(t.shown()).toMatchObject({ status: 'failed', exitCode: 2, endedAt: ENDED_AT })
})

it('lets the persisted exit of the held session win over a local recovery issue', async () => {
  const t = await run('recovery-issue')
  await act(async () => t.workerRecordsExit())
  await waitFor(() => expect(t.shown()).toMatchObject({ status: 'failed', exitCode: 2 }))
  expect(t.shown().recoveryIssue).toBe('codex_writer_locked')
  await t.rendererSave({ x: 40, y: 40 })
  expect(t.durableNode()).toMatchObject({ status: 'failed', exitCode: 2, endedAt: ENDED_AT })
  expect(t.shown()).toMatchObject({ status: 'failed', exitCode: 2, endedAt: ENDED_AT })
})

it('does not graft the old session exit onto a relaunched session (conflicting save)', async () => {
  const t = await run('plain')
  await act(async () => t.workerRecordsExit({ emit: false }))
  await t.rendererRelaunchesAndSaves()
  expect(t.durableNode()).toMatchObject({
    sessionId: 'relaunched-runtime',
    status: 'standby',
    endedAt: null,
    exitCode: null,
  })
})

it.each(['exited', 'failed'] as const)(
  'lets a persisted %s win over a local recovery issue',
  async status => {
    const t = await run('recovery-issue', status)
    await act(async () => t.workerRecordsExit())
    await waitFor(() => expect(t.shown().status).toBe(status))
  },
)

it('keeps the local lifecycle of a newer session that is being published', async () => {
  const t = await run('publishing-new-session')
  await act(async () => t.workerRecordsExit())
  await act(async () => {
    await Promise.resolve()
  })
  await waitFor(() => expect(t.shown().sessionId).toBe('new-runtime'))
  expect(t.shown()).toMatchObject({ status: 'running', exitCode: null, endedAt: null })
})
