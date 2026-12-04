import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTerminalGeometryRecorder } from '../../../src/app/main/controlSurface/terminalGeometryRecorder'
import type {
  NodeControlAppState,
  NodeControlAppStateStore,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import type { TerminalGeometryEvent } from '../../../src/shared/contracts/dto'
import { usePtyWorkspaceRuntimeSync } from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { registerWorkspaceDocumentPersistFlush } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../../unit/contexts/workspacePixelLayer.fixtures'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

/**
 * A1 (#913), renderer half: one committed resize reaches every connected renderer as the same
 * `geometry` event. While the Worker records geometry, none of them may change the document or
 * ask for a save; against an older Worker each keeps today's write.
 */

const SESSION_ID = 'session-1'

function terminalWorkspace(): WorkspaceState {
  const node = pixelNode({ kind: 'terminal', sessionId: SESSION_ID, status: 'running' })
  return {
    id: 'workspace-1',
    name: 'Workspace',
    path: '/tmp/workspace-1',
    worktreesRoot: '/tmp/workspace-1',
    nodes: [{ ...node, initialWidth: node.data.width, initialHeight: node.data.height }],
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  } as unknown as WorkspaceState
}

type ClientWrites = { geometryInStore: unknown; storeWrites: number; flushes: number }

/** One renderer: a fresh copy of the same document, its own PTY event source and Worker link. */
async function runRenderer(
  features: Record<string, unknown> | undefined,
  event: TerminalGeometryEvent,
): Promise<ClientWrites> {
  const listeners = new Set<(event: TerminalGeometryEvent) => void>()
  window.opencoveApi = {
    pty: {
      onData: () => () => undefined,
      onExit: () => () => undefined,
      onGeometry: (listener: (event: TerminalGeometryEvent) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      onState: () => () => undefined,
      onMetadata: () => () => undefined,
      onForeground: () => () => undefined,
      onResync: () => () => undefined,
    },
    controlSurface: { invoke: vi.fn(async () => ({ ok: true, features })) },
  } as never
  useAppStore.setState({ workspaces: [terminalWorkspace()], activeWorkspaceId: 'workspace-1' })
  const flush = vi.fn()
  const unregister = registerWorkspaceDocumentPersistFlush(flush)
  const rendered = renderHook(() => usePtyWorkspaceRuntimeSync(), {
    wrapper: ({ children }) => (
      <CanvasStoreTestProvider workspaceId="workspace-1">
        <ReactFlowProvider>{children}</ReactFlowProvider>
      </CanvasStoreTestProvider>
    ),
  })
  const storeListener = vi.fn()
  const unsubscribe = useAppStore.subscribe(storeListener)
  await act(async () => {
    listeners.forEach(listener => listener(event))
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
  unsubscribe()
  const result = {
    geometryInStore: useAppStore.getState().workspaces[0].nodes[0].data.terminalGeometry,
    storeWrites: storeListener.mock.calls.length,
    flushes: flush.mock.calls.length,
  }
  rendered.unmount()
  unregister()
  return result
}

describe('renderers beside a Worker that records geometry (A1, renderer half)', () => {
  const originalApi = window.opencoveApi
  afterEach(() => {
    cleanup()
    window.opencoveApi = originalApi
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  const resized: TerminalGeometryEvent = {
    sessionId: SESSION_ID,
    cols: 120,
    rows: 40,
    reason: 'frame_commit',
    revision: 2,
  }

  it('makes zero document writes in every connected renderer', async () => {
    const features = { terminalGeometryObservationV1: true }
    const clients = [
      await runRenderer(features, resized),
      await runRenderer(features, resized),
      await runRenderer(features, resized),
    ]

    expect(clients.map(client => client.geometryInStore ?? null)).toEqual([null, null, null])
    expect(clients.map(client => client.storeWrites)).toEqual([0, 0, 0])
    expect(clients.map(client => client.flushes)).toEqual([0, 0, 0])
  })

  it('A3: against a Worker without the capability every renderer writes as before', async () => {
    const clients = [
      await runRenderer({ agentExitObservationV1: true }, resized),
      await runRenderer(undefined, resized),
    ]

    expect(clients.map(client => client.geometryInStore)).toEqual([
      { cols: 120, rows: 40 },
      { cols: 120, rows: 40 },
    ])
    expect(clients.map(client => client.flushes)).toEqual([1, 1])
  })
})

describe('one drag, several clients, one writer (A1)', () => {
  const originalApi = window.opencoveApi
  afterEach(() => {
    cleanup()
    window.opencoveApi = originalApi
    vi.useRealTimers()
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  it('a burst of commits seen by two renderers is one shared write, and only the Worker makes it', async () => {
    vi.useFakeTimers()
    let state = {
      formatVersion: 1,
      activeWorkspaceId: 'workspace-1',
      settings: {},
      workspaces: [
        {
          id: 'workspace-1',
          nodes: [{ id: 'terminal-1', sessionId: SESSION_ID, kind: 'terminal' }],
        },
      ],
    } as unknown as NodeControlAppState
    let revision = 1
    const geometryWrites: unknown[] = []
    const store: NodeControlAppStateStore = {
      readAppState: async () => structuredClone(state),
      readAppStateRevision: async () => revision,
      writeAppState: async (next, options) => {
        expect(options?.expectedRevision).toBe(revision)
        state = structuredClone(next)
        revision += 1
        geometryWrites.push(state.workspaces[0].nodes[0].terminalGeometry)
        return { ok: true, level: 'full', bytes: 1, revision }
      },
    }
    const recorder = createTerminalGeometryRecorder({
      getStore: async () => store,
      now: () => new Date(Date.now()),
      log: () => undefined,
    })
    const features = { terminalGeometryObservationV1: true }

    const rendererWrites: ClientWrites[] = []
    for (const cols of [100, 110, 120, 130]) {
      const event: TerminalGeometryEvent = {
        sessionId: SESSION_ID,
        cols,
        rows: 40,
        reason: 'frame_commit',
      }
      // Every commit reaches the Worker's recorder and every renderer.
      recorder.observe({ sessionId: SESSION_ID, cols, rows: 40 })
      // eslint-disable-next-line no-await-in-loop -- Renderers run one after another against fresh copies.
      rendererWrites.push(await runRenderer(features, event), await runRenderer(features, event))
    }
    await vi.advanceTimersByTimeAsync(400)

    expect(rendererWrites.filter(w => w.storeWrites > 0 || w.flushes > 0)).toEqual([])
    expect(geometryWrites).toEqual([{ cols: 130, rows: 40 }])
  })
})
