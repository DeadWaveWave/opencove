import { act } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { useWorkspaceCanvasSpaceOwnership } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceOwnership'
import { readWorkspaceDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createSpace } from '../../support/canvasSelectionFixtures'
import { setDocumentNodes } from '../../support/documentNodes'
import { pixelNode } from './workspacePixelLayer.fixtures'

// #774 (1)(a), the owner's decision: a pending worktree-mismatch drop warning belongs to the
// workspace whose canvas started the drop. The canvas is not remounted on a switch, so the warning
// closes when the workspace changes and counts as Cancel: the window is back where it was, and
// nothing is written to the workspace that is shown now.

const REPO = '/tmp/repo'
const OTHER = '/tmp/other'
const START = { x: 50, y: 60 }
const NODE_IN_C = { x: 800, y: 100 }
const DROP_INTO_C = { x: 950, y: 200 }

afterEach(() => {
  vi.restoreAllMocks()
})

function terminalAt(id: string, position: { x: number; y: number }): Node<TerminalNodeData> {
  const node = {
    ...pixelNode({
      kind: 'terminal',
      sessionId: `${id}-session`,
      executionDirectory: REPO,
      expectedDirectory: REPO,
    }),
    id,
    position,
  }
  return { ...node, initialWidth: node.data.width, initialHeight: node.data.height }
}

function renderWarningInA() {
  const n1 = terminalAt('n1', START)
  createCanvasDocumentHarness({
    workspaceId: 'workspace-a',
    nodes: [n1],
    spaces: [
      createSpace('space-a', { x: 0, y: 0, width: 600, height: 400 }, ['n1']),
      {
        ...createSpace('space-c', { x: 700, y: 0, width: 500, height: 400 }, []),
        directoryPath: OTHER,
      },
    ],
  })
  const stateA = useAppStore.getState().workspaces[0]
  useAppStore.setState({
    workspaces: [
      stateA,
      {
        ...stateA,
        id: 'workspace-b',
        nodes: [terminalAt('b1', START)],
        spaces: [createSpace('space-b', { x: 0, y: 0, width: 600, height: 400 }, ['b1'])],
      },
    ],
  })
  let current = 'workspace-a'
  const view = renderInCanvasDocument(
    () => {
      const workspaceId = current
      const nodesOf = () => readWorkspaceDocument(workspaceId)?.nodes ?? []
      return useWorkspaceCanvasSpaceOwnership({
        workspaceId,
        workspacePath: REPO,
        reactFlow: {
          screenToFlowPosition: (point: { x: number; y: number }) => point,
          flowToScreenPosition: (point: { x: number; y: number }) => point,
          getNodes: nodesOf,
          getNode: (id: string) => nodesOf().find(node => node.id === id),
        } as never,
        nodeDragSession: {
          captureDragStartSpaceSelection: () => undefined,
          getDragStartSpaceSelection: () => null,
          clearDragStartSpaceSelection: () => undefined,
        },
        onShowMessage: vi.fn(),
        hideWorktreeMismatchDropWarning: false,
      })
    },
    { workspaceId: () => current },
  )
  const handlersOfA = view.result.current
  act(() =>
    handlersOfA.handleNodeDragStart(
      { clientX: 10, clientY: 10, shiftKey: true } as React.MouseEvent,
      n1,
      [n1],
    ),
  )
  act(() => {
    setDocumentNodes('workspace-a', [{ ...n1, position: NODE_IN_C }])
  })
  const dropped = readWorkspaceDocument('workspace-a')!.nodes[0]
  act(() =>
    handlersOfA.handleNodeDragStop(
      { clientX: DROP_INTO_C.x, clientY: DROP_INTO_C.y, shiftKey: true } as React.MouseEvent,
      dropped,
      [dropped],
    ),
  )
  const switchToB = () => {
    current = 'workspace-b'
    view.rerender()
  }
  return { view, handlersOfA, switchToB }
}

describe('a worktree-mismatch drop warning and a workspace switch', () => {
  it('opens the warning for the drop in A and puts the window back where it was', () => {
    const { view } = renderWarningInA()

    expect(view.result.current.spaceWorktreeMismatchDropWarning).toMatchObject({
      spaceId: 'space-c',
      terminalCount: 1,
    })
    expect(readWorkspaceDocument('workspace-a')!.nodes[0].position).toEqual(START)
  })

  it('closes the warning when the workspace changes, and writes nothing to the shown workspace', () => {
    const { view, switchToB } = renderWarningInA()
    const workspaceBBefore = readWorkspaceDocument('workspace-b')!
    const workspaceABefore = readWorkspaceDocument('workspace-a')!

    switchToB()

    expect(view.result.current.spaceWorktreeMismatchDropWarning).toBeNull()
    expect(readWorkspaceDocument('workspace-b')!.nodes).toBe(workspaceBBefore.nodes)
    expect(readWorkspaceDocument('workspace-b')!.spaces).toBe(workspaceBBefore.spaces)
    expect(readWorkspaceDocument('workspace-a')!.nodes).toBe(workspaceABefore.nodes)
    expect(readWorkspaceDocument('workspace-a')!.spaces).toBe(workspaceABefore.spaces)
    expect(readWorkspaceDocument('workspace-a')!.nodes[0].position).toEqual(START)
  })

  it('treats the switch as Cancel: a Continue that arrives afterwards applies no drop', () => {
    const { view, handlersOfA, switchToB } = renderWarningInA()
    switchToB()
    const workspaceBBefore = readWorkspaceDocument('workspace-b')!
    const workspaceABefore = readWorkspaceDocument('workspace-a')!

    act(() => handlersOfA.continueSpaceWorktreeMismatchDropWarning())
    act(() => view.result.current.continueSpaceWorktreeMismatchDropWarning())

    expect(readWorkspaceDocument('workspace-b')!.nodes).toBe(workspaceBBefore.nodes)
    expect(readWorkspaceDocument('workspace-b')!.spaces).toBe(workspaceBBefore.spaces)
    expect(readWorkspaceDocument('workspace-a')!.nodes).toBe(workspaceABefore.nodes)
    expect(readWorkspaceDocument('workspace-a')!.spaces).toBe(workspaceABefore.spaces)
    expect(readWorkspaceDocument('workspace-a')!.spaces[1].nodeIds).toEqual([])
  })

  it('keeps the warning while the workspace stays the same', () => {
    const { view } = renderWarningInA()

    view.rerender()

    expect(view.result.current.spaceWorktreeMismatchDropWarning).not.toBeNull()
  })
})
