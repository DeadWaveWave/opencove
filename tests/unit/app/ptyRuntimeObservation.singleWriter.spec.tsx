import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  TerminalDataEvent,
  TerminalExitEvent,
  TerminalGeometryEvent,
  TerminalSessionMetadataEvent,
  TerminalSessionStateEvent,
} from '../../../src/shared/contracts/dto'
import { usePtyWorkspaceRuntimeSync } from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceCanvasPtyTaskCompletion } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/usePtyTaskCompletion'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../contexts/workspacePixelLayer.fixtures'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

// Real nodes carry initialWidth/initialHeight; without them the canvas backfills them on its first
// write and that extra store notification would be counted as a projection.
function withInitialDimensions(node: ReturnType<typeof pixelNode>): ReturnType<typeof pixelNode> {
  return { ...node, initialWidth: node.data.width, initialHeight: node.data.height }
}

function agentWorkspace(): WorkspaceState {
  return {
    id: 'workspace-1',
    name: 'Workspace',
    path: '/tmp/workspace-1',
    worktreesRoot: '/tmp/workspace-1',
    nodes: [
      withInitialDimensions(
        pixelNode({
          kind: 'agent',
          sessionId: 'session-1',
          status: 'running',
          agent: {
            provider: 'codex',
            prompt: 'Ship it',
            model: null,
            effectiveModel: null,
            launchMode: 'new',
            resumeSessionId: null,
            resumeSessionIdVerified: false,
            executionDirectory: '/tmp/workspace-1',
            expectedDirectory: '/tmp/workspace-1',
            directoryMode: 'workspace',
            customDirectory: null,
            shouldCreateDirectory: false,
            taskId: null,
          },
        }),
      ),
    ],
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  } as unknown as WorkspaceState
}

function createPtySource() {
  const listeners = {
    data: new Set<(event: TerminalDataEvent) => void>(),
    exit: new Set<(event: TerminalExitEvent) => void>(),
    geometry: new Set<(event: TerminalGeometryEvent) => void>(),
    state: new Set<(event: TerminalSessionStateEvent) => void>(),
    metadata: new Set<(event: TerminalSessionMetadataEvent) => void>(),
    foreground: new Set<(event: never) => void>(),
  }
  const subscribe =
    <T,>(set: Set<(event: T) => void>) =>
    (listener: (event: T) => void) => {
      set.add(listener)
      return () => set.delete(listener)
    }
  return {
    api: {
      onData: subscribe(listeners.data),
      onExit: subscribe(listeners.exit),
      onGeometry: subscribe(listeners.geometry),
      onState: subscribe(listeners.state),
      onMetadata: subscribe(listeners.metadata),
      onForeground: subscribe(listeners.foreground),
      onResync: () => () => undefined,
    },
    emitExit: (event: TerminalExitEvent) => listeners.exit.forEach(listener => listener(event)),
    emitState: (event: TerminalSessionStateEvent) =>
      listeners.state.forEach(listener => listener(event)),
  }
}

// Shell runtime sync and the canvas task completion both observe the same PTY event hub, as in the app.
function renderObservers() {
  return renderHook(
    () => {
      const nodes = useAppStore(state => state.workspaces[0].nodes)
      usePtyWorkspaceRuntimeSync()
      useWorkspaceCanvasPtyTaskCompletion({
        workspaceId: 'workspace-1',
        nodes,
      })
    },
    {
      wrapper: ({ children }) => (
        <CanvasStoreTestProvider workspaceId="workspace-1">
          <ReactFlowProvider>{children}</ReactFlowProvider>
        </CanvasStoreTestProvider>
      ),
    },
  )
}

describe('one PTY event is one store write', () => {
  const originalApi = window.opencoveApi
  let source: ReturnType<typeof createPtySource>

  beforeEach(() => {
    source = createPtySource()
    window.opencoveApi = { pty: source.api } as never
    useAppStore.setState({ workspaces: [agentWorkspace()], activeWorkspaceId: 'workspace-1' })
  })

  afterEach(() => {
    cleanup()
    window.opencoveApi = originalApi
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  it('notifies store listeners once for a single agent exit', () => {
    renderObservers()
    const listener = vi.fn()
    const unsubscribe = useAppStore.subscribe(listener)

    act(() => {
      source.emitExit({ sessionId: 'session-1', exitCode: 0 })
    })
    unsubscribe()

    expect(useAppStore.getState().workspaces[0].nodes[0].data.status).toBe('exited')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('notifies store listeners once and dispatches no layout sync for a single agent state change', () => {
    renderObservers()
    const listener = vi.fn()
    const unsubscribe = useAppStore.subscribe(listener)

    const layoutSync = vi.fn()
    window.addEventListener('opencove:terminal-layout-sync', layoutSync)

    act(() => {
      source.emitState({ sessionId: 'session-1', state: 'standby' })
    })
    unsubscribe()
    window.removeEventListener('opencove:terminal-layout-sync', layoutSync)

    expect(layoutSync).not.toHaveBeenCalled()

    expect(
      useAppStore.getState().workspaces[0].nodes[0].data.agentRuntimeObservation,
    ).toMatchObject({ status: 'standby' })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('the renderer writes agent exit fields only for a Worker that does not record them', () => {
  const originalApi = window.opencoveApi
  let source: ReturnType<typeof createPtySource>

  const agentLifecycle = () => {
    const { status, endedAt, exitCode } = useAppStore.getState().workspaces[0].nodes[0].data
    return { status, endedAt, exitCode }
  }
  const advertise = (features: Record<string, unknown> | undefined) => {
    const invoke = vi.fn(async () => ({ ok: true, features }))
    window.opencoveApi = {
      pty: source.api,
      controlSurface: { invoke },
    } as never
    return invoke
  }
  const exitAgent = async () => {
    await act(async () => {
      source.emitExit({ sessionId: 'session-1', exitCode: 3 })
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  beforeEach(() => {
    source = createPtySource()
    useAppStore.setState({ workspaces: [agentWorkspace()], activeWorkspaceId: 'workspace-1' })
  })

  afterEach(() => {
    cleanup()
    window.opencoveApi = originalApi
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  it('leaves status, endedAt and exitCode to the Worker when it advertises agentExitObservationV1', async () => {
    const invoke = advertise({ agentExitObservationV1: true })
    renderObservers()

    await exitAgent()

    expect(agentLifecycle()).toEqual({ status: 'running', endedAt: null, exitCode: null })
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'query', id: 'system.capabilities' }),
    )
  })

  it.each([
    ['without the flag', { managedClaudeResumeBindingV1: true }],
    ['with the flag false', { agentExitObservationV1: false }],
    ['without any features', undefined],
  ])('keeps the legacy renderer write for a Worker %s', async (_name, features) => {
    advertise(features)
    renderObservers()

    await exitAgent()

    expect(agentLifecycle()).toMatchObject({ status: 'failed', exitCode: 3 })
    expect(agentLifecycle().endedAt).toEqual(expect.any(String))
  })

  it('keeps the legacy renderer write when the capability query fails', async () => {
    window.opencoveApi = {
      pty: source.api,
      controlSurface: {
        invoke: vi.fn(async () => {
          throw new Error('Worker unavailable')
        }),
      },
    } as never
    renderObservers()

    await exitAgent()

    expect(agentLifecycle()).toMatchObject({ status: 'failed', exitCode: 3 })
  })

  it('asks the Worker once per hook lifetime, however many agents exit', async () => {
    const invoke = advertise({ agentExitObservationV1: true })
    renderObservers()

    await exitAgent()
    await exitAgent()
    await exitAgent()

    // The store, not only the query count: no exit after the first may reach the renderer's write.
    expect(agentLifecycle()).toEqual({ status: 'running', endedAt: null, exitCode: null })
    expect(
      (invoke.mock.calls as unknown as { id: string }[][]).filter(
        ([request]) => request.id === 'system.capabilities',
      ),
    ).toHaveLength(1)
  })
})
