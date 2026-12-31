import React from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasNodesStore } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore'
import { useWorkspaceCanvasNodeDeleteConfirmation } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDeleteConfirmation'
import { subscribeWorkspaceNodesClosed } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeClosureEvents'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import {
  readWorkspaceDocument,
  registerWorkspaceDocumentPersistFlush,
} from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import {
  useCanvasUiCommands,
  useReadCanvasUi,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { pixelNode } from './workspacePixelLayer.fixtures'
import {
  seedWorkspaceCanvasStore,
  useWorkspaceCanvasStoreNodes,
} from '../../support/workspaceCanvasStoreHarness'
import { readDefaultAgentSettings } from '../../support/agentSettingsReader'

const mocks = vi.hoisted(() => ({ cleanup: vi.fn() }))
vi.mock('../../../src/contexts/workspace/presentation/renderer/utils/nodeRuntimeCleanup', () => ({
  cleanupNodeRuntimeArtifacts: mocks.cleanup,
}))

const disposers: Array<() => void> = []

const documentNodes = () => readWorkspaceDocument('workspace-1')?.nodes

function renderStore(nodes = [pixelNode()], onStoreWrite = vi.fn(), onFlush = vi.fn()) {
  seedWorkspaceCanvasStore({ nodes })
  // The store flushes through the persist flush the shell registered with the document module.
  disposers.push(registerWorkspaceDocumentPersistFlush(onFlush))
  // The write of the closure to the app store, which the canvas's node store no longer announces.
  disposers.push(useAppStore.subscribe(() => onStoreWrite()))
  return renderHook(
    () => {
      const store = useWorkspaceCanvasNodesStore({
        workspaceId: 'workspace-1',
        workspacePath: '',
        nodes: useWorkspaceCanvasStoreNodes(),
        standardWindowSizeBucket: 'regular',
        browserDefaultMode: 'iframe',
        readAgentSettings: readDefaultAgentSettings,
      })
      const confirmation = useWorkspaceCanvasNodeDeleteConfirmation({
        closeNode: store.closeNode,
      })
      const readUi = useReadCanvasUi()
      const ui = useCanvasUiCommands()
      return { ...store, confirmation, readUi, ui }
    },
    {
      wrapper: ({ children }): React.JSX.Element => (
        <ReactFlowProvider>
          <CanvasStoreTestProvider workspaceId="workspace-1">{children}</CanvasStoreTestProvider>
        </ReactFlowProvider>
      ),
    },
  )
}

describe('node store successful closure', () => {
  let unsubscribe: () => void
  beforeEach(() => {
    vi.clearAllMocks()
    unsubscribe = () => undefined
  })
  afterEach(() => {
    unsubscribe()
    while (disposers.length > 0) {
      disposers.pop()?.()
    }
    cleanup()
    vi.restoreAllMocks()
  })

  it('publishes once after commit and starts PTY cleanup without waiting for any visual or kill promise', async () => {
    const order: string[] = []
    mocks.cleanup.mockImplementation(() => {
      order.push('cleanup')
    })
    const kill = vi.fn(() => {
      order.push('kill')
      return new Promise<void>(() => undefined)
    })
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: { pty: { kill } },
    })
    const view = renderStore(
      [pixelNode()],
      vi.fn(() => {
        order.push('commit')
      }),
      vi.fn(() => {
        order.push('flush')
      }),
    )
    const closed = vi.fn((ids: string[]) => {
      expect(ids).toEqual(['terminal-1'])
      expect(documentNodes()).toEqual([])
      order.push('closed')
    })
    unsubscribe = subscribeWorkspaceNodesClosed(closed)
    await act(() => view.result.current.closeNode('terminal-1'))
    expect(order).toEqual(['cleanup', 'kill', 'commit', 'closed', 'flush'])
    expect(closed).toHaveBeenCalledTimes(1)
    await act(() => view.result.current.closeNode('terminal-1'))
    expect(closed).toHaveBeenCalledTimes(1)
    expect(kill).toHaveBeenCalledTimes(1)
  })

  // Its restore got no answer, so no result comes that would end the session after the close.
  it('ends the session from before of a window that is closed while it waits for its restore', async () => {
    const kill = vi.fn(async () => undefined)
    Object.defineProperty(window, 'opencoveApi', { configurable: true, value: { pty: { kill } } })
    const view = renderStore([
      pixelNode({
        sessionId: '',
        runtimeSessionBinding: { phase: 'preparing', sessionId: 'before' },
      }),
    ])

    await act(() => view.result.current.closeNode('terminal-1'))
    expect(documentNodes()).toEqual([])
    expect(kill).toHaveBeenCalledWith({ sessionId: 'before' })
  })

  it.each(['image', 'website'] as const)(
    'notifies %s removal only after its existing cleanup completes',
    async kind => {
      let release: () => void = () => undefined
      const nativeCleanup = vi.fn(
        () =>
          new Promise<void>(resolve => {
            release = resolve
          }),
      )
      Object.defineProperty(window, 'opencoveApi', {
        configurable: true,
        value: {
          workspace: { deleteCanvasImage: nativeCleanup },
          websiteWindow: { close: nativeCleanup },
        },
      })
      const node = pixelNode({
        kind,
        sessionId: '',
        image:
          kind === 'image'
            ? {
                assetId: 'asset',
                mimeType: 'image/png',
                fileName: null,
                naturalWidth: 10,
                naturalHeight: 10,
              }
            : null,
      })
      const committed = vi.fn()
      const view = renderStore([node], committed)
      const closed = vi.fn()
      unsubscribe = subscribeWorkspaceNodesClosed(closed)
      const closing = view.result.current.closeNode(node.id)
      expect(nativeCleanup).toHaveBeenCalledTimes(1)
      expect(committed).not.toHaveBeenCalled()
      expect(closed).not.toHaveBeenCalled()
      await act(async () => {
        release()
        await closing
      })
      expect(documentNodes()).toEqual([])
      expect(closed).toHaveBeenCalledExactlyOnceWith([node.id])
    },
  )

  it('uses the latest committed nodes after an async cleanup, so a vanished node is not closed again', async () => {
    let release: () => void = () => undefined
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: {
        websiteWindow: {
          close: () =>
            new Promise<void>(resolve => {
              release = resolve
            }),
        },
      },
    })
    const view = renderStore([pixelNode({ kind: 'website', sessionId: '' })])
    const closed = vi.fn()
    unsubscribe = subscribeWorkspaceNodesClosed(closed)
    const closing = view.result.current.closeNode('terminal-1')
    act(() => seedWorkspaceCanvasStore({ nodes: [] }))
    expect(closed).not.toHaveBeenCalled()
    await act(async () => {
      release()
      await closing
    })
    expect(closed).not.toHaveBeenCalled()
  })

  it('does not treat missing nodes, cancelled confirmation or hydration changes as successful close', async () => {
    const note = pixelNode({ kind: 'note', sessionId: '' })
    const view = renderStore([note])
    const closed = vi.fn()
    unsubscribe = subscribeWorkspaceNodesClosed(closed)
    await act(() => view.result.current.closeNode('missing'))
    act(() => view.result.current.confirmation.requestNodeDelete([note.id]))
    expect(view.result.current.readUi().nodeDeleteConfirmation).not.toBeNull()
    act(() => view.result.current.ui.closeDialog('nodeDeleteConfirmation'))
    await act(() => view.result.current.confirmation.confirmNodeDelete())
    act(() => seedWorkspaceCanvasStore({ nodes: [] }))
    expect(closed).not.toHaveBeenCalled()
  })
})
