import React from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { WorkspaceCanvas } from '../../../src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas'
import { ROW } from '../../support/nodeDragHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import {
  seedWorkspaceCanvasStore,
  useWorkspaceCanvasStoreNodes,
} from '../../support/workspaceCanvasStoreHarness'
import { agentSettingsProps } from '../../support/agentSettingsReader'

// Inner calls the node store once per render and keeps calling it after S9, so its calls count
// Inner's renders (commits). The canvas state hook is not used: S9 deletes it.
const innerRenders = vi.hoisted(() => ({ count: 0 }))

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNodesStore')
      >()
    return {
      ...actual,
      useWorkspaceCanvasNodesStore: (
        ...args: Parameters<typeof actual.useWorkspaceCanvasNodesStore>
      ) => {
        innerRenders.count += 1
        return actual.useWorkspaceCanvasNodesStore(...args)
      },
    }
  },
)

// The instance of the real `useReactFlow()` and the store API of the real `useStoreApi()` are
// stable: React Flow memoises the first on `viewportInitialized` only, and the second is the
// provider's own store. The mock returns one object each too. A new object per render would
// re-run every effect that depends on it, among them the trackpad gesture effect whose cleanup
// sets state, and render Inner a second time for a reason the app does not have (S7, PR 3: that
// was the second render of PR 2's review, section 6, and it was the mock's).
const reactFlowInstance = vi.hoisted(() => ({
  screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
  setCenter: () => undefined,
  getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  setViewport: () => undefined,
}))

const reactFlowHandlers = vi.hoisted(() => ({
  onNodesChange: null as null | ((changes: unknown[]) => void),
}))

// A faithful enough React Flow store: `useStore` subscribes to it, so a change of
// `nodesSelectionActive` re-renders the component that selects it, as the real one does.
const reactFlowStoreApi = vi.hoisted(() => {
  const state: Record<string, unknown> = {
    nodes: [],
    transform: [0, 0, 1],
    userSelectionActive: false,
    nodesSelectionActive: false,
  }
  const listeners = new Set<(state: Record<string, unknown>) => void>()
  return {
    state,
    setState: (partial: Record<string, unknown>) => {
      Object.assign(state, partial)
      listeners.forEach(listener => listener(state))
    },
    getState: () => state,
    subscribe: (listener: (state: Record<string, unknown>) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
})

vi.mock('@xyflow/react', async importOriginal => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const { useSyncExternalStore, useRef } = await import('react')

  return {
    ReactFlowProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useReactFlow: () => reactFlowInstance,
    useStore: (selector: (state: unknown) => unknown) => {
      const cache = useRef<{ value: unknown } | null>(null)
      return useSyncExternalStore(reactFlowStoreApi.subscribe, () => {
        const next = selector(reactFlowStoreApi.state)
        // Equal by content keeps the same snapshot, as React Flow's shallow equality does.
        if (cache.current && JSON.stringify(cache.current.value) === JSON.stringify(next)) {
          return cache.current.value
        }
        cache.current = { value: next }
        return next
      })
    },
    useStoreApi: () => reactFlowStoreApi,
    ViewportPortal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    // The select changes of this spec go through the real reducer, as they do under React Flow.
    applyNodeChanges: actual.applyNodeChanges,
    ReactFlow: ({
      nodes,
      panOnDrag,
      selectionOnDrag,
      onNodesChange,
      children,
    }: {
      nodes: Array<{ id: string; type: string; data: unknown; selected?: boolean }>
      children?: React.ReactNode
      panOnDrag?: boolean
      selectionOnDrag?: boolean
      onNodesChange?: (changes: unknown[]) => void
    }) => {
      reactFlowHandlers.onNodesChange = onNodesChange ?? null
      reactFlowStoreApi.state.nodes = nodes
      return (
        <div
          data-testid="flow"
          data-pan-on-drag={String(panOnDrag)}
          data-selection-on-drag={String(selectionOnDrag)}
        >
          {children}
        </div>
      )
    },
    Background: () => null,
    Controls: () => null,
    MiniMap: () => null,
    BackgroundVariant: { Dots: 'dots' },
    SelectionMode: { Partial: 'partial' },
    MarkerType: { ArrowClosed: 'arrowclosed' },
    PanOnScrollMode: { Free: 'free' },
    Handle: () => null,
    Position: { Left: 'left', Right: 'right' },
  }
})

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/windowSignals/WorkspaceWindowSignals',
  () => ({ WorkspaceWindowSignals: () => null }),
)

function stubOpencoveApi(): void {
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    writable: true,
    value: {
      pty: {
        spawn: vi.fn(),
        kill: vi.fn(async () => undefined),
        onData: vi.fn(() => () => undefined),
        onExit: vi.fn(() => () => undefined),
        onState: vi.fn(() => () => undefined),
        onMetadata: vi.fn(() => () => undefined),
      },
      workspace: { ensureDirectory: vi.fn(async () => undefined) },
      agent: { launch: vi.fn() },
      task: { suggestTitle: vi.fn() },
    },
  })
}

function CanvasHarness() {
  const nodes = useWorkspaceCanvasStoreNodes()
  return (
    <WorkspaceCanvas
      workspaceId="workspace-1"
      workspacePath="/tmp/repo"
      worktreesRoot=""
      nodes={nodes}
      spaces={[]}
      activeSpaceId={null}
      onActiveSpaceChange={() => undefined}
      isMinimapVisible={false}
      onMinimapVisibilityChange={() => undefined}
      {...agentSettingsProps(DEFAULT_AGENT_SETTINGS)}
    />
  )
}

// What renders `WorkspaceCanvasInner` (S9 of #647, Decision 1): its configuration, not the canvas's
// own state. The Shift key is input observation of the view, so a key down and up render the view
// (React Flow's `panOnDrag` follows it) and not Inner with its 28 hooks.
describe('WorkspaceCanvasInner render scope', () => {
  function pressShift(type: 'keydown' | 'keyup') {
    act(() => {
      window.dispatchEvent(new KeyboardEvent(type, { key: 'Shift', bubbles: true }))
    })
  }

  it('renders no Inner commit for Shift down and none for Shift up, and the view follows both', async () => {
    stubOpencoveApi()
    seedWorkspaceCanvasStore({ nodes: createRowNodes(['a', 'b']) })
    render(<CanvasHarness />)
    await act(async () => {})
    expect(screen.getByTestId('flow').dataset.panOnDrag).toBe('true')

    let before = innerRenders.count
    pressShift('keydown')
    expect(screen.getByTestId('flow').dataset.panOnDrag).toBe('false')
    expect(screen.getByTestId('flow').dataset.selectionOnDrag).toBe('true')
    expect(innerRenders.count - before).toBe(0)

    before = innerRenders.count
    pressShift('keyup')
    expect(screen.getByTestId('flow').dataset.panOnDrag).toBe('true')
    expect(screen.getByTestId('flow').dataset.selectionOnDrag).toBe('false')
    expect(innerRenders.count - before).toBe(0)
  })

  // Guard (S9 of #647, PR 2): a node drag frame writes the canvas store and renders the leaves
  // that subscribe to it, never Inner. The start and the release of a gesture write the canvas
  // store too, since the gesture's shared facts live there now; none of them renders Inner.
  it('renders no Inner commit for the 120 frames of a node drag', async () => {
    stubOpencoveApi()
    seedWorkspaceCanvasStore({ nodes: ROW() })
    render(<CanvasHarness />)
    await act(async () => {})
    const before = innerRenders.count

    for (let frame = 1; frame <= 120; frame += 1) {
      act(() => {
        reactFlowHandlers.onNodesChange?.([
          { type: 'position', id: 'a', position: { x: frame, y: 30 }, dragging: true },
        ])
      })
    }
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 60))
    })

    expect(innerRenders.count - before).toBe(0)
  })
})
