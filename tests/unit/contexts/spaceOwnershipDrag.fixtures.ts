import type React from 'react'
import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import type {
  TerminalNodeData,
  WorkspaceSpaceState,
} from '../../../src/contexts/workspace/presentation/renderer/types'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import { createRowNodes, createSpace } from '../../support/canvasSelectionFixtures'
import { setDocumentNodes } from '../../support/documentNodes'
import { renderSpaceOwnershipInDocument } from '../../support/spaceOwnershipHarness'
import { pixelNode } from './workspacePixelLayer.fixtures'

/** A node drag on the real ownership hook and the real store, step by step. */

export const A_RECT = { x: 0, y: 0, width: 600, height: 400 }
export const C_RECT = { x: 700, y: 0, width: 500, height: 400 }
export const REPO = '/tmp/repo'
export const OTHER = '/tmp/other'
export const DROP_INTO_C = { x: 950, y: 200 }
export const NODE_IN_C = { x: 800, y: 100 }

// The nodes carry the initial size that the node store would otherwise add with its first write.
function sized(node: Node<TerminalNodeData>): Node<TerminalNodeData> {
  return { ...node, initialWidth: node.data.width, initialHeight: node.data.height }
}

export function note(id: string, x: number, y: number): Node<TerminalNodeData> {
  return sized({ ...createRowNodes([id])[0], position: { x, y } })
}

export function terminal(
  id: string,
  x: number,
  y: number,
  directories: { execution: string; expected: string | null },
): Node<TerminalNodeData> {
  return sized({
    ...pixelNode({
      kind: 'terminal',
      sessionId: `${id}-session`,
      executionDirectory: directories.execution,
      expectedDirectory: directories.expected,
    }),
    id,
    position: { x, y },
  })
}

export function taskDoing(id: string, x: number, y: number): Node<TerminalNodeData> {
  return sized({
    ...pixelNode({
      kind: 'task',
      sessionId: '',
      task: {
        requirement: 'r',
        status: 'doing',
        linkedAgentNodeId: null,
      } as never,
    }),
    id,
    position: { x, y },
  })
}

export function spaceA(nodeIds = ['n1']): WorkspaceSpaceState {
  return createSpace('space-a', A_RECT, nodeIds)
}

export function spaceC(directoryPath = REPO): WorkspaceSpaceState {
  return { ...createSpace('space-c', C_RECT, []), directoryPath }
}

export type View = ReturnType<typeof renderSpaceOwnershipInDocument>
export const keepSelection = { clientX: 10, clientY: 10, shiftKey: true } as React.MouseEvent

export function startDrag(
  view: View,
  harness: ReturnType<typeof createCanvasDocumentHarness>,
  id: string,
) {
  const node = harness.readStoreDocument().nodes.find(item => item.id === id)!
  act(() => view.result.current.ownership.handleNodeDragStart({ ...keepSelection }, node, [node]))
  return node
}

/** What the release commit of React Flow leaves behind: the node at its dropped position. */
export function releaseAt(
  harness: ReturnType<typeof createCanvasDocumentHarness>,
  id: string,
  position: { x: number; y: number },
) {
  act(() => {
    setDocumentNodes(
      harness.workspaceId,
      harness
        .readStoreDocument()
        .nodes.map(node => (node.id === id ? { ...node, position } : node)),
    )
  })
  return harness.readStoreDocument().nodes.find(item => item.id === id)!
}

export function stopAt(view: View, node: Node<TerminalNodeData>, point: { x: number; y: number }) {
  const { ownership } = view.result.current
  act(() =>
    ownership.handleNodeDragStop(
      { clientX: point.x, clientY: point.y, shiftKey: true } as React.MouseEvent,
      node,
      [node],
    ),
  )
}

export function setup(
  nodes: Node<TerminalNodeData>[],
  spaces: WorkspaceSpaceState[] = [spaceA(), spaceC()],
  options: Parameters<typeof renderSpaceOwnershipInDocument>[1] = {},
) {
  const harness = createCanvasDocumentHarness({ nodes, spaces })
  const view = renderSpaceOwnershipInDocument(harness, options)
  return { harness, view }
}

// Off the 24-unit grid, so that a snap to a Space edge (1 unit) beats a snap to the grid (2 units).
export const FREE_AT = { x: 1418, y: 816 }
export const FREE_DROP = { x: 1500, y: 900 }
