import { act } from '@testing-library/react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasInteractions } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useInteractions'
import type { SelectionDraftState } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/types'
import {
  useCanvasSelectionCommands,
  useReadCanvasSelection,
} from '@contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '@contexts/workspace/presentation/renderer/types'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'

// Guards for S9 PR 1 (#647). The Shift key and the pane-click suppression moved to their owners:
// the pointer handlers read `event.shiftKey` only, and the suppression is spent by its own hook.
// What the handlers do must not change, so each case holds on the base and after.

// What the base's interactions hook also takes (a ref the canvas state held for the Shift key).
// The hook ignores it after the change; it is not part of the params there.
const legacyShiftRef = { isShiftPressedRef: { current: false } }

function setup({ isTrackpadCanvasMode = false }: { isTrackpadCanvasMode?: boolean } = {}) {
  createCanvasDocumentHarness({ nodes: createRowNodes(['a', 'b']) })
  const pane = document.createElement('div')
  pane.className = 'react-flow__pane'
  document.body.append(pane)
  const canvas = document.createElement('div')
  const selectionDraftRef: { current: SelectionDraftState | null } = { current: null }
  const reactFlow = {
    screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
    getNodes: () => createRowNodes(['a', 'b']),
    getNode: () => undefined,
  } as unknown as ReactFlowInstance<Node<TerminalNodeData>, Edge>
  const view = renderInCanvasDocument(() => ({
    interactions: useWorkspaceCanvasInteractions({
      canvasRef: { current: canvas },
      isTrackpadCanvasMode,
      focusNodeOnClick: false,
      focusNodeTargetZoom: 1,
      websiteWindowsEnabled: false,
      websiteWindowPasteEnabled: false,
      ...legacyShiftRef,
      selectionDraftRef,
      reactFlow,
      workspaceId: 'guards',
      workspacePath: '/tmp/repo',
      defaultTerminalProfileId: null,
      terminalFontSize: 13,
      terminalDisplayMetrics: {} as never,
      standardWindowSizeBucket: 'regular',
      browserDefaultMode: 'headless' as never,
      createNodeForSession: vi.fn(async () => null),
      createNoteNode: vi.fn(() => null),
      createImageNode: vi.fn(() => null),
      createWebsiteNode: vi.fn(() => null),
    }),
    selection: useCanvasSelectionCommands(),
    readSelection: useReadCanvasSelection(),
  }))
  const pointer = (x: number, y: number, shiftKey = false) =>
    ({
      button: 0,
      buttons: 1,
      shiftKey,
      target: pane,
      clientX: x,
      clientY: y,
      pointerId: 1,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }) as unknown as React.PointerEvent<HTMLDivElement>
  return { ...view, pane, selectionDraftRef, pointer }
}

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe('the marquee start in mouse mode', () => {
  it('starts a marquee that toggles when the pointer goes down with Shift held', () => {
    const { result, pointer, selectionDraftRef } = setup()

    act(() => result.current.interactions.handleCanvasPointerDownCapture(pointer(10, 10, true)))

    expect(selectionDraftRef.current).toMatchObject({
      phase: 'active',
      toggleSelection: true,
      startX: 10,
      startY: 10,
    })
  })

  it('starts no marquee without Shift: a drag on the pane pans', () => {
    const { result, pointer, selectionDraftRef } = setup()

    act(() => result.current.interactions.handleCanvasPointerDownCapture(pointer(10, 10)))

    expect(selectionDraftRef.current).toBeNull()
  })

  it('starts a marquee that does not toggle in trackpad mode', () => {
    const { result, pointer, selectionDraftRef } = setup({ isTrackpadCanvasMode: true })

    act(() => result.current.interactions.handleCanvasPointerDownCapture(pointer(10, 10)))

    expect(selectionDraftRef.current).toMatchObject({ phase: 'active', toggleSelection: false })
  })
})

describe('the pane click after a pane drag', () => {
  function dragPane(setupResult: ReturnType<typeof setup>) {
    const { result, pointer } = setupResult
    act(() => result.current.interactions.handleCanvasPointerDownCapture(pointer(10, 10)))
    act(() => result.current.interactions.handleCanvasPointerMoveCapture(pointer(60, 60)))
    act(() => {
      result.current.interactions.handleCanvasPointerUpCapture(pointer(60, 60))
    })
  }

  it('is ignored once: the selection stays, and the next click clears it', () => {
    const state = setup()
    act(() => state.result.current.selection.select({ nodeIds: ['a'], spaceIds: [] }))
    dragPane(state)

    act(() => state.result.current.interactions.handlePaneClick({ button: 0 } as React.MouseEvent))
    expect(state.result.current.readSelection().nodeIds).toEqual(['a'])

    act(() => state.result.current.interactions.handlePaneClick({ button: 0 } as React.MouseEvent))
    expect(state.result.current.readSelection().nodeIds).toEqual([])
  })

  it('is not ignored once the click comes after the next task', () => {
    const state = setup()
    act(() => state.result.current.selection.select({ nodeIds: ['a'], spaceIds: [] }))
    dragPane(state)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    act(() => state.result.current.interactions.handlePaneClick({ button: 0 } as React.MouseEvent))

    expect(state.result.current.readSelection().nodeIds).toEqual([])
  })

  it('clears the selection on a plain click, with no drag before it', () => {
    const state = setup()
    act(() => state.result.current.selection.select({ nodeIds: ['a'], spaceIds: [] }))

    act(() => state.result.current.interactions.handlePaneClick({ button: 0 } as React.MouseEvent))

    expect(state.result.current.readSelection().nodeIds).toEqual([])
  })
})
