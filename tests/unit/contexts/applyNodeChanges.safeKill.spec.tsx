import React, { useLayoutEffect, useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  CANVAS_STORE_TEST_WORKSPACE_ID,
  CanvasStoreTestProvider,
} from '../../support/canvasStoreTestHarness'
import { changePathIntoState } from '../../support/changePathCallbacks'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import { useWorkspaceCanvasNodePublishers } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasNodePublishers'
import {
  useCanvasInteraction,
  useCanvasSelectionCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { CanvasInteractionState } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStore.interaction'

const selectSnapGuides = (interaction: CanvasInteractionState) => interaction.snapGuides

vi.mock('@xyflow/react', () => {
  return {
    // The change path reads the drag surface mode of React Flow's store when a batch runs.
    useStoreApi: () => ({ getState: () => ({}) }),
    applyNodeChanges: (
      changes: Array<Record<string, unknown>>,
      nodes: Array<Record<string, unknown>>,
    ) => {
      return changes.reduce<Array<Record<string, unknown>>>((currentNodes, change) => {
        if (change.type === 'position' && change.position) {
          return currentNodes.map(node =>
            node.id === change.id
              ? {
                  ...node,
                  position: change.position,
                }
              : node,
          )
        }

        if (change.type === 'select' && typeof change.selected === 'boolean') {
          return currentNodes.map(node =>
            node.id === change.id
              ? {
                  ...node,
                  selected: change.selected,
                }
              : node,
          )
        }

        return currentNodes
      }, nodes)
    },
  }
})

describe('useWorkspaceCanvasApplyNodeChanges', () => {
  it.each<[string, Partial<TerminalNodeData>]>([
    ['the session of a window', { sessionId: 'session-1' }],
    [
      'the session from before of a window that waits for its restore',
      {
        sessionId: '',
        runtimeSessionBinding: { phase: 'preparing', sessionId: 'session-1' },
      },
    ],
  ])(
    'ends %s on remove and leaks no rejection of it',
    async (_name, held) => {
      const kill = vi.fn(async () => {
        throw new Error('boom')
      })

      Object.defineProperty(window, 'opencoveApi', {
        configurable: true,
        writable: true,
        value: {
          pty: {
            kill,
          },
        },
      })

      const { useWorkspaceCanvasApplyNodeChanges } =
        await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useApplyNodeChanges')
      const { useWorkspaceCanvasNodeDragSession } =
        await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDragSession')

      const initialNodes: Node<TerminalNodeData>[] = [
        {
          id: 'node-1',
          type: 'terminalNode',
          position: { x: 0, y: 0 },
          data: {
            sessionId: '',
            title: 't',
            width: 520,
            height: 360,
            kind: 'terminal',
            status: null,
            startedAt: null,
            endedAt: null,
            exitCode: null,
            lastError: null,
            scrollback: null,
            agent: null,
            task: null,
            note: null,
            ...held,
          },
          draggable: true,
          selectable: true,
        },
      ]

      // The change path reads the nodes of the document, as the store holds them when a batch runs.
      createCanvasDocumentHarness({
        workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
        nodes: initialNodes,
      })

      function Harness() {
        const [nodes, setNodes] = useState(initialNodes)
        const nodeDragSession = useWorkspaceCanvasNodeDragSession({
          workspaceId: 'workspace-remove',
        })

        const { applyChanges: apply } = useWorkspaceCanvasApplyNodeChanges({
          ...changePathIntoState(setNodes),
          clearAgentLaunchToken: () => undefined,
          normalizePosition: (_nodeId, desired) => desired,
          applyPendingScrollbacks: next => next,
          nodes,
          nodeDragSession,
        })

        return (
          <div>
            <div data-testid="count">{nodes.length}</div>
            <button
              type="button"
              onClick={() => apply([{ type: 'remove', id: 'node-1' } as never])}
            >
              Remove
            </button>
          </div>
        )
      }

      render(<Harness />, { wrapper: CanvasStoreTestProvider })

      fireEvent.click(screen.getByRole('button', { name: 'Remove' }))

      expect(kill).toHaveBeenCalledWith({ sessionId: 'session-1' })
      expect(screen.getByTestId('count')).toHaveTextContent('0')

      await Promise.resolve()
    },
    15_000,
  )

  it('requests persist flush when dragging a node with selected spaces', async () => {
    const { useWorkspaceCanvasApplyNodeChanges } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useApplyNodeChanges')
    const { useWorkspaceCanvasNodeDragSession } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDragSession')

    const initialNodes: Node<TerminalNodeData>[] = [
      {
        id: 'outside-node',
        type: 'terminalNode',
        position: { x: 120, y: 220 },
        data: {
          sessionId: 'outside-session',
          title: 'outside',
          width: 460,
          height: 300,
          kind: 'terminal',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: null,
          task: null,
          note: null,
        },
        draggable: true,
        selectable: true,
      },
      {
        id: 'inside-node',
        type: 'terminalNode',
        position: { x: 840, y: 240 },
        data: {
          sessionId: 'inside-session',
          title: 'inside',
          width: 460,
          height: 300,
          kind: 'terminal',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: null,
          task: null,
          note: null,
        },
        draggable: true,
        selectable: true,
      },
    ]

    const initialSpaces: WorkspaceSpaceState[] = [
      {
        id: 'selected-space',
        name: 'Selected Space',
        directoryPath: '/repo/demo',
        targetMountId: null,
        labelColor: null,
        nodeIds: ['inside-node'],
        rect: { x: 800, y: 200, width: 540, height: 380 },
      },
    ]

    // The session reads the Spaces from the store and writes the released frame there.
    const documentHarness = createCanvasDocumentHarness({
      workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
      nodes: initialNodes,
      spaces: initialSpaces,
    })

    function Harness() {
      const [nodes, setNodes] = useState(initialNodes)
      const publishers = useWorkspaceCanvasNodePublishers({
        workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
      })
      const selection = useCanvasSelectionCommands()
      useLayoutEffect(() => {
        // The selection lives in the canvas store; the base of a batch is decorated from it.
        selection.setNodeIds(['outside-node'])
        selection.setSpaceIds(['selected-space'])
      }, [selection])
      const nodeDragSession = useWorkspaceCanvasNodeDragSession({
        workspaceId: 'workspace-persist',
      })

      // The release is the real write: the Space frame reaches the document with a flush.
      const { applyChanges: apply } = useWorkspaceCanvasApplyNodeChanges({
        ...changePathIntoState(setNodes, publishers.commitNodesRelease),
        clearAgentLaunchToken: () => undefined,
        normalizePosition: (_nodeId, desired) => desired,
        applyPendingScrollbacks: next => next,
        nodes,
        nodeDragSession,
      })

      return (
        <button
          type="button"
          onClick={() => {
            apply([
              {
                type: 'position',
                id: 'outside-node',
                position: { x: 120, y: 400 },
                dragging: true,
              } as never,
            ])
            apply([
              {
                type: 'position',
                id: 'outside-node',
                position: { x: 120, y: 410 },
                dragging: true,
              } as never,
            ])
            apply([
              {
                type: 'position',
                id: 'outside-node',
                position: { x: 120, y: 410 },
                dragging: false,
              } as never,
            ])
          }}
        >
          Drag
        </button>
      )
    }

    render(<Harness />, { wrapper: CanvasStoreTestProvider })

    fireEvent.click(screen.getByRole('button', { name: 'Drag' }))

    expect(documentHarness.readStoreDocument().spaces).toEqual([
      {
        id: 'selected-space',
        name: 'Selected Space',
        directoryPath: '/repo/demo',
        targetMountId: null,
        labelColor: null,
        nodeIds: ['inside-node'],
        rect: { x: 800, y: 390, width: 540, height: 380 },
      },
    ])
    expect(documentHarness.flush).toHaveBeenCalledTimes(1)
  })

  it('keeps live guides during drag and commits snapping on release', async () => {
    const { useWorkspaceCanvasApplyNodeChanges } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useApplyNodeChanges')
    const { useWorkspaceCanvasNodeDragSession } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodeDragSession')

    const initialNodes: Node<TerminalNodeData>[] = [
      {
        id: 'snap-a',
        type: 'terminalNode',
        position: { x: 100, y: 100 },
        data: {
          sessionId: 'snap-a-session',
          title: 'snap-a',
          width: 220,
          height: 140,
          kind: 'note',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: null,
          task: null,
          note: { text: 'snap-a' },
        },
        draggable: true,
        selectable: true,
      },
      {
        id: 'snap-b',
        type: 'terminalNode',
        position: { x: 620, y: 420 },
        data: {
          sessionId: 'snap-b-session',
          title: 'snap-b',
          width: 220,
          height: 140,
          kind: 'note',
          status: null,
          startedAt: null,
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: null,
          task: null,
          note: { text: 'snap-b' },
        },
        draggable: true,
        selectable: true,
      },
    ]

    createCanvasDocumentHarness({
      workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
      nodes: initialNodes,
    })

    function Harness() {
      const [nodes, setNodes] = useState(initialNodes)
      const snapGuides = useCanvasInteraction(selectSnapGuides)
      const nodeDragSession = useWorkspaceCanvasNodeDragSession({
        workspaceId: 'workspace-snap',
      })

      const { applyChanges: apply } = useWorkspaceCanvasApplyNodeChanges({
        ...changePathIntoState(setNodes),
        clearAgentLaunchToken: () => undefined,
        normalizePosition: (_nodeId, desired) => desired,
        applyPendingScrollbacks: next => next,
        nodes,
        nodeDragSession,
      })

      const movedNode = nodes.find(node => node.id === 'snap-b')

      return (
        <div>
          <div data-testid="node-position">
            {movedNode?.position.x},{movedNode?.position.y}
          </div>
          <div data-testid="guide-count">{snapGuides?.length ?? 0}</div>
          <button
            type="button"
            onClick={() =>
              apply([
                {
                  type: 'position',
                  id: 'snap-b',
                  position: { x: 104, y: 430 },
                  dragging: true,
                } as never,
              ])
            }
          >
            Drag
          </button>
          <button
            type="button"
            onClick={() =>
              apply([
                {
                  type: 'position',
                  id: 'snap-b',
                  position: { x: 104, y: 430 },
                  dragging: false,
                } as never,
              ])
            }
          >
            Drop
          </button>
        </div>
      )
    }

    render(<Harness />, {
      wrapper: ({ children }) => (
        <CanvasStoreTestProvider magneticSnapping>{children}</CanvasStoreTestProvider>
      ),
    })

    fireEvent.click(screen.getByRole('button', { name: 'Drag' }))
    await waitFor(() => {
      expect(screen.getByTestId('node-position')).toHaveTextContent('104,430')
      expect(screen.getByTestId('guide-count')).toHaveTextContent('1')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Drop' }))
    await waitFor(() => {
      expect(screen.getByTestId('node-position')).toHaveTextContent('100,432')
      expect(screen.getByTestId('guide-count')).toHaveTextContent('0')
    })
  })
})
