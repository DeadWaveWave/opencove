import React from 'react'
import { act, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client } from '../../support/convergence/client'
import { autosave as mountAutosave } from '../../support/convergence/lifecycle'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { createTerminalGeometryRecorder } from '../../../src/app/main/controlSurface/terminalGeometryRecorder'
import { usePtyWorkspaceRuntimeSync } from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import type { NodeControlAppStateStore } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'
import type { TerminalGeometryEvent } from '../../../src/shared/contracts/dto'

/**
 * A1 (#913): one drag of several committed resizes, one real renderer pipeline (store, autosave,
 * `writeState` over the CAS server of the convergence harness) and the Worker's recorder writing
 * to the same server. Shared-document writes are counted by writer. The convergence harness holds
 * one renderer per process (the app store is a module singleton), so the second, third... renderer
 * is covered by `terminalGeometryRendererWrites.spec.tsx`, which runs N fresh renderers.
 */

const SESSION_ID = 'terminal-runtime'
const COMMITS = [100, 110, 120, 130]

let client: Client | undefined
afterEach(async () => {
  await client?.close()
  client = undefined
  vi.useRealTimers()
})

function terminalGeometryOnServer(c: Client) {
  const node = c.server.template.workspaces[0].nodes.find(n => n.id === 'terminal')
  return node?.terminalGeometry
}

function terminalGeometryInRenderer() {
  return useAppStore.getState().workspaces[0].nodes.find(n => n.id === 'terminal')?.data
    .terminalGeometry
}

async function drag(options: { workerRecords: boolean }) {
  client = new Client(false, 'web', 'committed')
  const c = client
  const listeners = new Set<(event: TerminalGeometryEvent) => void>()
  const features = options.workerRecords ? { terminalGeometryObservationV1: true } : {}
  const persistence = window.opencoveApi.persistence
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: {
      ...window.opencoveApi,
      persistence,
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
    },
  })
  // Counts the shared-document writes whose state changes the node's terminalGeometry, by writer.
  let writer: 'worker' | 'renderer' = 'renderer'
  const geometryWrites = { worker: 0, renderer: 0 }
  const write = c.server.write.bind(c.server)
  c.server.write = (state, raw) => {
    const before = JSON.stringify(terminalGeometryOnServer(c) ?? null)
    const receipt = write(state, raw)
    if (JSON.stringify(terminalGeometryOnServer(c) ?? null) !== before) {
      geometryWrites[writer] += 1
    }
    return receipt
  }
  const workerStore: NodeControlAppStateStore = {
    readAppState: async () => structuredClone(c.server.template) as never,
    readAppStateRevision: async () => c.server.model.revision,
    writeAppState: async (next, expected) => {
      if (expected?.expectedRevision !== c.server.model.revision) {
        return {
          ok: false,
          reason: 'unknown',
          error: createAppErrorDescriptor('persistence.invalid_state', {
            debugMessage: 'App state revision conflict (test)',
          }),
        }
      }
      writer = 'worker'
      try {
        c.server.write(next as never)
      } finally {
        writer = 'renderer'
      }
      return { ok: true, level: 'full', bytes: 1, revision: c.server.model.revision }
    },
  }
  const recorder = createTerminalGeometryRecorder({
    getStore: async () => workerStore,
    now: () => new Date(Date.now()),
    log: () => undefined,
  })
  await c.step('connect-delivery')
  // The real autosave consumer and the PTY observer, as the shell mounts them.
  const autosave = renderHook(
    () => {
      usePtyWorkspaceRuntimeSync()
    },
    {
      wrapper: ({ children }) => (
        <CanvasStoreTestProvider workspaceId="project">
          <ReactFlowProvider>{children}</ReactFlowProvider>
        </CanvasStoreTestProvider>
      ),
    },
  )
  let autosaveHook!: ReturnType<typeof mountAutosave>
  await act(async () => {
    autosaveHook = mountAutosave(c)
  })
  await c.settle()
  for (const cols of COMMITS) {
    if (options.workerRecords) {
      recorder.observe({ sessionId: SESSION_ID, cols, rows: 40 })
    }
    await act(async () => {
      listeners.forEach(listener =>
        listener({ sessionId: SESSION_ID, cols, rows: 40, reason: 'frame_commit' }),
      )
      await vi.advanceTimersByTimeAsync(50)
    })
  }
  await c.settle()
  await c.settle()
  autosave.unmount()
  autosaveHook.unmount()
  return {
    workerWrites: geometryWrites.worker,
    rendererWrites: geometryWrites.renderer,
    onServer: terminalGeometryOnServer(c),
    inRenderer: terminalGeometryInRenderer(),
  }
}

describe('one drag, one real renderer pipeline, one Worker (A1)', () => {
  it('a burst of commits is one shared write by the Worker and none by the renderer', async () => {
    const result = await drag({ workerRecords: true })

    expect(result.workerWrites).toBe(1)
    expect(result.rendererWrites).toBe(0)
    expect(result.onServer).toEqual({ cols: 130, rows: 40 })
    // The renderer reads the Worker's value through the normal sync pull.
    expect(result.inRenderer).toEqual({ cols: 130, rows: 40 })
  })

  it('A3: against a Worker without the capability the renderer writes as before', async () => {
    const result = await drag({ workerRecords: false })

    expect(result.workerWrites).toBe(0)
    expect(result.rendererWrites).toBeGreaterThanOrEqual(1)
    expect(result.onServer).toEqual({ cols: 130, rows: 40 })
  })
})
