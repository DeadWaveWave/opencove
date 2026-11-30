import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Node } from '@xyflow/react'
import type {
  AgentSessionSummary,
  TerminalSessionMetadataEvent,
  TerminalSessionStateEvent,
} from '@shared/contracts/dto'
import type { TerminalNodeData } from '@contexts/workspace/presentation/renderer/types'
import { createPtyEventHub, type PtyEventHub } from '@app/renderer/shell/utils/ptyEventHub'
import { notifyTerminalTitleChanged } from '@contexts/workspace/presentation/renderer/utils/terminalTitleSignal'
import {
  CANVAS_STORE_TEST_WORKSPACE_ID,
  CanvasStoreTestProvider,
} from '../../support/canvasStoreTestHarness'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import { storeBackedChannelsOf } from '../../support/workspaceCanvasStoreHarness'
import { useWorkspaceCanvasPtyTaskCompletion } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/usePtyTaskCompletion'

const shared = vi.hoisted(() => ({ hub: null as PtyEventHub | null }))
const writer = vi.hoisted(() => ({ updateNodes: (() => undefined) as (...args: never[]) => void }))
vi.mock(
  '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasNodeWriter',
  () => ({
    useCanvasNodeWriter: () => ({ updateNodes: writer.updateNodes, updateCanvasDocument: vi.fn() }),
  }),
)
vi.mock('@app/renderer/shell/utils/ptyEventHub', async importOriginal => ({
  ...(await importOriginal<typeof import('@app/renderer/shell/utils/ptyEventHub')>()),
  getPtyEventHub: () => shared.hub!,
}))

async function renderAgentWindow(
  agent: Partial<NonNullable<TerminalNodeData['agent']>> = {},
  data: Partial<TerminalNodeData> = {},
) {
  let emitMetadata!: (event: TerminalSessionMetadataEvent) => void
  let emitState!: (event: TerminalSessionStateEvent) => void
  shared.hub = createPtyEventHub({
    onData: () => () => undefined,
    onExit: () => () => undefined,
    onState: listener => {
      emitState = listener
      return () => undefined
    },
    onMetadata: listener => {
      emitMetadata = listener
      return () => undefined
    },
  })
  shared.hub.onMetadata(() => undefined)
  emitMetadata({ sessionId: 'runtime-1', resumeSessionId: 'resume-1' })
  createCanvasDocumentHarness({
    workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
    nodes: [
      {
        id: 'agent-1',
        position: { x: 0, y: 0 },
        data: {
          sessionId: 'runtime-1',
          kind: 'agent',
          title: 'claude · opus',
          ...data,
          agent: {
            provider: 'claude-code',
            launchMode: 'new',
            taskId: null,
            resumeSessionId: 'resume-1',
            resumeSessionIdVerified: true,
            ...agent,
          },
        },
      } as Node<TerminalNodeData>,
    ],
  })
  const { nodesRef } = storeBackedChannelsOf(CANVAS_STORE_TEST_WORKSPACE_ID)
  writer.updateNodes = vi.fn(
    (updater: (nodes: Node<TerminalNodeData>[]) => Node<TerminalNodeData>[]) => {
      nodesRef.current = updater(nodesRef.current)
    },
  )
  let sessionTitle = 'Fix stray terminal characters'
  const query = vi.fn(
    async (): Promise<AgentSessionSummary[]> => [
      {
        sessionId: 'resume-1',
        provider: 'claude-code',
        cwd: '/project',
        title: sessionTitle,
        preview: null,
        startedAt: null,
        updatedAt: null,
        source: 'claude-jsonl',
      },
    ],
  )
  renderHook(() => useWorkspaceCanvasPtyTaskCompletion({ listAgentSessions: query }), {
    wrapper: CanvasStoreTestProvider,
  })
  await act(async () => undefined)
  return {
    query,
    title: () => nodesRef.current[0].data.title,
    renameSession: (title: string) => {
      sessionTitle = title
    },
    emitState: async (state: TerminalSessionStateEvent['state']) =>
      await act(async () => emitState({ sessionId: 'runtime-1', state, source: 'claude_hook' })),
  }
}

describe('Agent window title follows its provider session', () => {
  afterEach(() => {
    cleanup()
    shared.hub?.dispose()
    shared.hub = null
  })

  it('re-reads the session title when a later turn ends, not only while the launch title shows', async () => {
    const window = await renderAgentWindow()
    expect(window.title()).toBe('claude · Fix stray terminal characters')

    window.renameSession('Terminal replay gate')
    await window.emitState('working')
    await window.emitState('standby')
    expect(window.title()).toBe('claude · Terminal replay gate')

    // A standby re-broadcast while idle is not a turn end.
    const requests = window.query.mock.calls.length
    await window.emitState('standby')
    expect(window.query).toHaveBeenCalledTimes(requests)
  })

  it('re-reads the session title when the agent retitles its terminal, which /rename does without a turn', async () => {
    const window = await renderAgentWindow()
    window.renameSession('Renamed with /rename')
    await act(async () => notifyTerminalTitleChanged('runtime-1'))
    expect(window.title()).toBe('claude · Renamed with /rename')

    const requests = window.query.mock.calls.length
    await act(async () => notifyTerminalTitleChanged('another-runtime'))
    expect(window.query).toHaveBeenCalledTimes(requests)
  })

  it('follows the session title of a resumed window', async () => {
    const window = await renderAgentWindow({ launchMode: 'resume' })
    expect(window.title()).toBe('claude · Fix stray terminal characters')
  })

  it('keeps a title the user gave the window in OpenCove', async () => {
    const window = await renderAgentWindow({}, { title: 'My window', titlePinnedByUser: true })
    window.renameSession('Renamed with /rename')
    await act(async () => notifyTerminalTitleChanged('runtime-1'))
    await window.emitState('working')
    await window.emitState('standby')
    expect(window.title()).toBe('My window')
  })
})
