import React, { useRef } from 'react'
import { act, render } from '@testing-library/react'
import { ReactFlowProvider, type Node, type ReactFlowInstance } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasSelectionDraft } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSelectionDraft'
import { useWorkspaceCanvasState } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasState'
import { WorkspaceSelectionDraftOverlay } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSelectionDraftOverlay'
import { useReadCanvasSelection } from '@contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '@contexts/workspace/presentation/renderer/types'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import { stubFrames } from '../../support/nodeDragHarness'

// The marquee's session has one owner (S9 of #647). While it runs, React Flow's select batches
// must not rewrite the selection, the overlay shows only the active phase, and a switch of
// workspace ends it with the workspace: a pointer up that comes after the switch writes nothing to
// the new workspace.

type Probe = {
  draft: ReturnType<typeof useWorkspaceCanvasSelectionDraft>
  sync: (nodeIds: readonly string[]) => void
  readSelection: () => { nodeIds: readonly string[] }
}

const WORKSPACE_A = 'workspace-a'
const WORKSPACE_B = 'workspace-b'
let probe: Probe
let shown = WORKSPACE_A
const nodes = createRowNodes(['a', 'b', 'c'])
const reactFlow = {
  screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
  getNodes: () => nodes,
} as unknown as ReactFlowInstance<Node<TerminalNodeData>>

function Harness() {
  const canvasState = useWorkspaceCanvasState({ nodes, spaces: [] })
  const canvasRef = useRef<HTMLDivElement | null>(null)
  const draft = useWorkspaceCanvasSelectionDraft({
    workspaceId: shown,
    isTrackpadCanvasMode: true,
    reactFlow,
  })
  probe = {
    draft,
    sync: canvasState.syncSelectedNodeIds,
    readSelection: useReadCanvasSelection() as Probe['readSelection'],
  }
  return (
    <div ref={canvasRef}>
      <WorkspaceSelectionDraftOverlay canvasRef={canvasRef} />
    </div>
  )
}

function mount() {
  createCanvasDocumentHarness({ workspaceId: WORKSPACE_A, nodes })
  const pane = document.createElement('div')
  pane.className = 'react-flow__pane'
  document.body.append(pane)
  const view = render(
    <ReactFlowProvider>
      <CanvasStoreTestProvider workspaceId={shown}>
        <Harness />
      </CanvasStoreTestProvider>
    </ReactFlowProvider>,
  )
  const rerenderShown = () =>
    view.rerender(
      <ReactFlowProvider>
        <CanvasStoreTestProvider workspaceId={shown}>
          <Harness />
        </CanvasStoreTestProvider>
      </ReactFlowProvider>,
    )
  const pointer = (x: number, y: number) =>
    ({
      button: 0,
      buttons: 1,
      shiftKey: false,
      target: pane,
      clientX: x,
      clientY: y,
      pointerId: 1,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    }) as unknown as React.PointerEvent<HTMLDivElement>
  return { pane, pointer, rerenderShown, runFrames: stubFrames() }
}

afterEach(() => {
  shown = WORKSPACE_A
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const overlay = () => document.querySelector('.workspace-selection-draft')

describe('the marquee overlay', () => {
  it('shows while the session is active, hides while it settles, and stays gone after it ends', () => {
    const { pointer, runFrames } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))
    expect(overlay()?.getAttribute('data-selection-phase')).toBe('active')

    act(() => probe.draft.handleCanvasPointerMoveCapture(pointer(120, 120)))
    runFrames()
    expect(overlay()).not.toBeNull()

    act(() => {
      probe.draft.handleCanvasPointerUpCapture({ clientX: 120, clientY: 120 })
    })
    expect(overlay()).toBeNull()

    runFrames()
    runFrames()
    expect(overlay()).toBeNull()
  })

  it('draws the rectangle of the last pointer, once per animation frame', () => {
    const { pointer, runFrames } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))

    act(() => {
      probe.draft.handleCanvasPointerMoveCapture(pointer(50, 50))
      probe.draft.handleCanvasPointerMoveCapture(pointer(90, 70))
    })
    runFrames()

    const style = (overlay() as HTMLElement).style
    expect(style.width).toBe('80px')
    expect(style.height).toBe('60px')
  })
})

describe('the selection that React Flow reports during a marquee', () => {
  it('is ignored while the session is active and while it settles, and applies once it ended', () => {
    const { pointer, runFrames } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))

    act(() => probe.sync(['a']))
    expect(probe.readSelection().nodeIds).toEqual([])

    act(() => {
      probe.draft.handleCanvasPointerUpCapture({ clientX: 150, clientY: 150 })
    })
    act(() => probe.sync(['b']))
    expect(probe.readSelection().nodeIds).not.toEqual(['b'])

    runFrames()
    runFrames()
    act(() => probe.sync(['c']))
    expect(probe.readSelection().nodeIds).toEqual(['c'])
  })

  it('applies with no marquee at all', () => {
    mount()

    act(() => probe.sync(['a']))

    expect(probe.readSelection().nodeIds).toEqual(['a'])
  })
})

describe('a marquee across a workspace switch', () => {
  it('ends with its workspace: a pointer up after the switch writes no selection to the next one', () => {
    const { pointer, rerenderShown, runFrames } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))
    act(() => probe.draft.handleCanvasPointerMoveCapture(pointer(300, 300)))

    shown = WORKSPACE_B
    act(() => rerenderShown())
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 1, clientX: 300, clientY: 300 }),
      )
    })
    runFrames()
    runFrames()

    expect(probe.readSelection().nodeIds).toEqual([])
    expect(overlay()).toBeNull()
  })

  it('shows no marquee in the next workspace', () => {
    const { pointer, rerenderShown } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))
    expect(overlay()).not.toBeNull()

    shown = WORKSPACE_B
    act(() => rerenderShown())

    expect(overlay()).toBeNull()
  })
})

describe('a marquee that starts while the last one settles', () => {
  it('is not ended by the frames of the session that settled before it', () => {
    const { pointer, runFrames } = mount()
    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(10, 10)))
    act(() => probe.draft.handleCanvasPointerMoveCapture(pointer(150, 150)))
    runFrames()
    act(() => {
      probe.draft.handleCanvasPointerUpCapture({ clientX: 150, clientY: 150 })
    })
    expect(overlay()).toBeNull()

    act(() => probe.draft.handleCanvasPointerDownCapture(pointer(200, 200)))
    expect(overlay()?.getAttribute('data-selection-phase')).toBe('active')
    runFrames()
    runFrames()

    expect(overlay()?.getAttribute('data-selection-phase')).toBe('active')
  })
})
