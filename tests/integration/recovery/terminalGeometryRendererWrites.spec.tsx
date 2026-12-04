import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalGeometryEvent } from '../../../src/shared/contracts/dto'
import { usePtyWorkspaceRuntimeSync } from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { registerWorkspaceDocumentPersistFlush } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../../unit/contexts/workspacePixelLayer.fixtures'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

/**
 * A1 (#913), renderer half. This file imports no module added by #913, so it runs on the base commit
 * and fails there on the count assertion: one committed resize reaches every connected renderer as the same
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
