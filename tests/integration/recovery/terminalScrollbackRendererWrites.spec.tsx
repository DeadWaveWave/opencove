import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TerminalDataEvent } from '../../../src/shared/contracts/dto'
import { installBrowserOpenCoveApi } from '../../../src/app/renderer/browser/browserOpenCoveApi'
import { usePtyWorkspaceRuntimeSync } from '../../../src/app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { persistNodeScrollback } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore.scrollbackPersistence'
import { useScrollbackStore } from '../../../src/contexts/workspace/presentation/renderer/store/useScrollbackStore'
import { resetTerminalScrollbackCapability } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication'
import { flushScheduledScrollbackWrites } from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule'
import type { WorkspaceState } from '../../../src/contexts/workspace/presentation/renderer/types'
import { pixelNode } from '../../unit/contexts/workspacePixelLayer.fixtures'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'

/**
 * #919, renderer half. This file imports no module added by #919, so it runs on the base commit and
 * fails there on the count assertion: every connected renderer uploads the same terminal's rolling
 * buffer. While the Worker checkpoints a session-bound terminal's scrollback itself (the one durable
 * copy), none of them may upload it. Against an older Worker each keeps today's upload.
 */

const SESSION_ID = 'session-1'
const OUTPUT = 'OUTPUT_OF_A_LIVE_TERMINAL\r\n'

function workspaces(sessionId: string): WorkspaceState[] {
  const node = pixelNode({ kind: 'terminal', sessionId, status: 'running' })
  const inactive = {
    id: 'workspace-inactive',
    name: 'Inactive',
    path: '/tmp/workspace-inactive',
    worktreesRoot: '/tmp/workspace-inactive',
    nodes: [{ ...node, id: 'inactive-terminal' }],
    spaces: [],
    activeSpaceId: null,
    spaceArchiveRecords: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    isMinimapVisible: true,
  }
  return [
    { ...inactive, id: 'workspace-active', nodes: [] },
    inactive,
  ] as unknown as WorkspaceState[]
}

type Uploads = { mounted: number; inactive: number }

/** One renderer: its own Worker link, PTY event source and persistence port. */
async function runRenderer(
  features: Record<string, unknown> | undefined,
  options: { sessionId?: string } = {},
): Promise<Uploads> {
  const sessionId = options.sessionId ?? SESSION_ID
  const dataListeners = new Set<(event: TerminalDataEvent) => void>()
  const writeNodeScrollback = vi.fn(async () => ({ ok: true, level: 'full', bytes: 0 }))
  window.opencoveApi = {
    persistence: { writeNodeScrollback, writeAgentNodePlaceholderScrollback: vi.fn() },
    pty: {
      onData: (listener: (event: TerminalDataEvent) => void) => {
        dataListeners.add(listener)
        return () => dataListeners.delete(listener)
      },
      onExit: () => () => undefined,
      onGeometry: () => () => undefined,
      onState: () => () => undefined,
      onMetadata: () => () => undefined,
      onForeground: () => () => undefined,
      onResync: () => () => undefined,
    },
    controlSurface: { invoke: vi.fn(async () => ({ ok: true, features })) },
  } as never
  useScrollbackStore.getState().clearAllScrollbacks()
  useAppStore.setState({
    workspaces: workspaces(sessionId),
    activeWorkspaceId: 'workspace-active',
  })
  const rendered = renderHook(() => usePtyWorkspaceRuntimeSync(), {
    wrapper: ({ children }) => (
      <CanvasStoreTestProvider workspaceId="workspace-active">
        <ReactFlowProvider>{children}</ReactFlowProvider>
      </CanvasStoreTestProvider>
    ),
  })
  const settle = async () => {
    await act(async () => {
      for (let tick = 0; tick < 6; tick += 1) {
        await Promise.resolve()
      }
      flushScheduledScrollbackWrites()
    })
  }

  // A mounted terminal: what `updateNodeScrollback` hands to the persistence schedule.
  persistNodeScrollback(
    pixelNode({ kind: 'terminal', sessionId, status: 'running' }) as never,
    OUTPUT,
  )
  await settle()
  const mounted = writeNodeScrollback.mock.calls.length

  // A terminal of a workspace that is not shown: output of its session.
  await act(async () => {
    dataListeners.forEach(listener => listener({ sessionId, data: OUTPUT }))
  })
  await settle()
  const inactive = writeNodeScrollback.mock.calls.length - mounted

  rendered.unmount()
  return { mounted, inactive }
}

describe('renderers beside a Worker that checkpoints terminal scrollback (#919, renderer half)', () => {
  const originalApi = window.opencoveApi
  afterEach(() => {
    cleanup()
    resetTerminalScrollbackCapability()
    window.opencoveApi = originalApi
    useAppStore.setState({ workspaces: [], activeWorkspaceId: null })
  })

  it('makes zero scrollback uploads in every connected renderer', async () => {
    const features = { terminalScrollbackCheckpointV1: true }
    const clients = [
      await runRenderer(features),
      await runRenderer(features),
      await runRenderer(features),
    ]

    expect(clients).toEqual([
      { mounted: 0, inactive: 0 },
      { mounted: 0, inactive: 0 },
      { mounted: 0, inactive: 0 },
    ])
  })

  it('against a Worker without the capability every renderer uploads as before', async () => {
    const clients = [
      await runRenderer({ terminalGeometryObservationV1: true }),
      await runRenderer(undefined),
    ]

    for (const client of clients) {
      expect(client.mounted).toBeGreaterThanOrEqual(1)
      expect(client.inactive).toBeGreaterThanOrEqual(1)
    }
  })

  it('still uploads the scrollback of a terminal that has no session', async () => {
    const client = await runRenderer({ terminalScrollbackCheckpointV1: true }, { sessionId: ' ' })

    expect(client.mounted).toBeGreaterThanOrEqual(1)
  })

  describe('a Web tab', () => {
    /** The browser API over a stubbed Worker: counts the upload commands it receives. */
    async function runWebTab(features: Record<string, unknown>): Promise<number> {
      const envelope = (value: unknown) =>
        new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value }))
      const uploads: unknown[] = []
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init: { body: string }) => {
          const request = JSON.parse(init.body) as { id: string }
          if (request.id === 'sync.writeNodeScrollback') {
            uploads.push(request)
            return envelope({ ok: true, level: 'full', bytes: 0 })
          }
          return envelope({ features })
        }),
      )
      installBrowserOpenCoveApi()
      persistNodeScrollback(
        pixelNode({ kind: 'terminal', sessionId: SESSION_ID, status: 'running' }) as never,
        OUTPUT,
      )
      await act(async () => {
        for (let tick = 0; tick < 10; tick += 1) {
          await new Promise(resolvePromise => setTimeout(resolvePromise, 0))
        }
        flushScheduledScrollbackWrites()
      })
      vi.unstubAllGlobals()
      return uploads.length
    }

    it('makes zero uploads beside a capable Worker, and uploads beside one that is not', async () => {
      expect(await runWebTab({ terminalScrollbackCheckpointV1: true })).toBe(0)
      expect(await runWebTab({})).toBeGreaterThanOrEqual(1)
    })
  })
})
