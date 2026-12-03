import React, { useState } from 'react'
import { act, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { AgentSettings } from '../../../src/contexts/settings/domain/agentSettings'
import type { CanvasSelectionCommands } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStore.selection'
import type { CanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands'
import type { WorkspaceCollapseValue } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseContext'
import { useCanvasCollapseStore } from '../../../src/contexts/workspace/presentation/renderer/store/useCanvasCollapseStore'
import {
  applyRuntimeObservation,
  commitCanvasDocument,
} from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { WorkspaceCanvas } from '../../../src/contexts/workspace/presentation/renderer/components/WorkspaceCanvas'
import { ROW } from '../../support/nodeDragHarness'
import { createRowNodes } from '../../support/canvasSelectionFixtures'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'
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

// Rendered inside the view, so inside the canvas store: it hands the test the selection commands
// of the store that is shown, as a Space selection from the Space overlay would write them.
const canvasProbe = vi.hoisted(() => ({
  selection: null as null | CanvasSelectionCommands,
  readInteraction: null as null | (() => { nodeDrag: { isDragging: boolean } }),
  commands: null as null | CanvasCommands,
  collapse: null as null | WorkspaceCollapseValue,
}))

// What Inner hands `CanvasEffects`: the real component renders, and its props are recorded.
const effectsProps = vi.hoisted(() => ({
  last: null as null | Record<string, unknown>,
}))

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects',
  async importOriginal => {
    const actual =
      await importOriginal<
        typeof import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects')
      >()
    return {
      ...actual,
      CanvasEffects: (props: Parameters<typeof actual.CanvasEffects>[0]) => {
        effectsProps.last = props as unknown as Record<string, unknown>
        return actual.CanvasEffects(props)
      },
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/windowSignals/WorkspaceWindowSignals',
  async () => {
    const {
      useCanvasSelectionCommands: useSelectionCommands,
      useReadCanvasInteraction: useReadInteraction,
    } =
      await import('../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext')
    const { useCanvasCommands } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands.context')
    const { useWorkspaceCollapse } =
      await import('../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/collapse/WorkspaceCollapseContext')
    return {
      WorkspaceWindowSignals: () => {
        canvasProbe.selection = useSelectionCommands()
        canvasProbe.readInteraction = useReadInteraction()
        canvasProbe.commands = useCanvasCommands()
        canvasProbe.collapse = useWorkspaceCollapse()
        return null
      },
    }
  },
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

// The shell hands the canvas its own request object (#821, D5): one prop, one identity.
const FOCUS_REQUEST = { kind: 'space', spaceId: 'space-9', sequence: 3 } as const

const harnessControls = vi.hoisted(() => ({
  setSettings: null as null | ((settings: AgentSettings) => void),
}))

// Stands in for `WorkspaceMain`: what it passes the canvas, and what changes the shell makes to it.
// It passes no document: the canvas subscribes to it (S9 of #647).
function CanvasHarness() {
  const [settings, setSettings] = useState<AgentSettings>(DEFAULT_AGENT_SETTINGS)
  harnessControls.setSettings = setSettings
  return (
    <WorkspaceCanvas
      workspaceId="workspace-1"
      workspacePath="/tmp/repo"
      worktreesRoot=""
      activeSpaceId={null}
      focusRequest={FOCUS_REQUEST}
      {...agentSettingsProps(settings)}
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

  async function mount(): Promise<void> {
    stubOpencoveApi()
    reactFlowStoreApi.setState({ width: 800, height: 600, minZoom: 0.1, maxZoom: 2 })
    seedWorkspaceCanvasStore({ nodes: createRowNodes(['a', 'b']) })
    render(<CanvasHarness />)
    await act(async () => {})
  }

  async function innerCommitsFor(action: () => void | Promise<void>): Promise<number> {
    const before = innerRenders.count
    await act(async () => {
      await action()
    })
    return innerRenders.count - before
  }

  // The document reaches the canvas by subscription (S9 of #647, Decision 2): a write renders the
  // leaves that read it, not Inner and its 28 hooks. Each write below renders Inner once when the
  // shell hands it the nodes as a prop.
  it('renders no Inner commit for a runtime observation of a window', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      applyRuntimeObservation(workspaces => ({
        nextWorkspaces: workspaces.map(workspace => ({
          ...workspace,
          nodes: workspace.nodes.map(node =>
            node.id === 'a'
              ? { ...node, data: { ...node.data, status: 'working' as never } }
              : node,
          ),
        })),
        didChange: true,
        durableDidChange: false,
      }))
    })

    expect(commits).toBe(0)
  })

  it('renders no Inner commit for a title edit', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      commitCanvasDocument('workspace-1', document => ({
        ...document,
        nodes: document.nodes.map(node =>
          node.id === 'a' ? { ...node, data: { ...node.data, title: 'Renamed' } } : node,
        ),
      }))
    })

    expect(commits).toBe(0)
  })

  it('renders no Inner commit for a select batch', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      reactFlowHandlers.onNodesChange?.([{ type: 'select', id: 'a', selected: true }])
    })

    expect(commits).toBe(0)
  })

  // Guard: the Space selection never rendered Inner (the base subscribes to the node ids only).
  it('renders no Inner commit for a Space selection', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      canvasProbe.selection?.setSpaceIds(['space-1'])
    })

    expect(commits).toBe(0)
  })

  it('renders no Inner commit for a collapse toggle', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      useCanvasCollapseStore.getState().update('workspace-1', current => ({
        ...current,
        collapsedNodeIds: { ...current.collapsedNodeIds, a: true },
      }))
    })

    expect(commits).toBe(0)
  })

  it('renders no Inner commit for a canvas resize', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      reactFlowStoreApi.setState({ width: 1024, height: 768 })
    })

    expect(commits).toBe(0)
  })

  // #821 item 4: the explorer, the worktree operations, collapse undo and the input detector keep
  // their state in the `ui` slice, and the leaves that show it subscribe. A user action renders
  // them and not Inner with its 28 hooks. Each row is one action; the base rendered Inner for each.
  describe('feature-local UI state renders no Inner commit', () => {
    async function mountWithSpace(): Promise<void> {
      stubOpencoveApi()
      reactFlowStoreApi.setState({ width: 800, height: 600, minZoom: 0.1, maxZoom: 2 })
      seedWorkspaceCanvasStore({
        nodes: createRowNodes(['a', 'b']),
        spaces: [
          {
            id: 'space-1',
            name: 's1',
            directoryPath: '/tmp/repo',
            targetMountId: null,
            labelColor: null,
            nodeIds: ['a', 'b'],
            rect: { x: 0, y: 0, width: 800, height: 400 },
          } as never,
        ],
      })
      render(<CanvasHarness />)
      await act(async () => {})
    }

    function dispatchWheel(deltaX: number, deltaY: number, ctrlKey = false): void {
      document.querySelector('.workspace-canvas')!.dispatchEvent(
        new WheelEvent('wheel', {
          deltaX,
          deltaY,
          deltaMode: 0,
          ctrlKey,
          bubbles: true,
          cancelable: true,
        }),
      )
    }

    it('for the explorer: open, a clipboard write, a quick preview and close', async () => {
      await mountWithSpace()

      expect(await innerCommitsFor(() => canvasProbe.commands!.explorer.toggle('space-1'))).toBe(0)
      expect(
        await innerCommitsFor(() =>
          canvasProbe.commands!.explorer.setClipboard({
            mode: 'copy',
            entry: { name: 'a.txt' },
          } as never),
        ),
      ).toBe(0)
      expect(
        await innerCommitsFor(async () => {
          canvasProbe.commands!.explorer.preview('space-1', 'file:///tmp/repo/a.txt')
          await vi.waitFor(() =>
            expect(document.querySelector('.workspace-space-quick-preview')).not.toBeNull(),
          )
        }),
      ).toBe(0)
      expect(await innerCommitsFor(() => canvasProbe.commands!.explorer.close())).toBe(0)
      expect(document.querySelector('.workspace-space-quick-preview')).toBeNull()
    })

    it('for a worktree operation: open and close', async () => {
      await mountWithSpace()

      expect(
        await innerCommitsFor(() =>
          canvasProbe.commands!.worktrees.openCreate('space-1', { x: 1, y: 1 }),
        ),
      ).toBe(0)
      expect(document.querySelector('.workspace-space-worktree__header')).not.toBeNull()
      expect(
        await innerCommitsFor(() => canvasProbe.commands!.worktrees.close('space-worktree-0')),
      ).toBe(0)
      expect(document.querySelector('.workspace-space-worktree__header')).toBeNull()
    })

    it('for collapse and arrange, and for its undo', async () => {
      await mountWithSpace()

      expect(await innerCommitsFor(() => canvasProbe.collapse!.collapseAndArrange('space-1'))).toBe(
        0,
      )
      expect(canvasProbe.collapse!.canUndoArrange('space-1')).toBe(true)
      expect(await innerCommitsFor(() => canvasProbe.collapse!.undoArrange('space-1'))).toBe(0)
      expect(canvasProbe.collapse!.canUndoArrange('space-1')).toBe(false)
    })

    it('for a detected-mode flip, the first wheel event of a gesture and the lock gap', async () => {
      await mountWithSpace()
      const canvas = document.querySelector('.workspace-canvas') as HTMLElement
      expect(canvas.dataset.canvasInputMode).toBe('mouse')

      const flip = await innerCommitsFor(() => {
        dispatchWheel(0, 2, true)
        dispatchWheel(1.1, 1.8)
        dispatchWheel(1, 1.5)
      })
      expect(canvas.dataset.canvasInputMode).toBe('trackpad')
      expect(canvas.dataset.coveWheelGestureCaptureActive).toBe('true')
      expect(flip).toBe(0)

      const gap = await innerCommitsFor(() => new Promise(resolve => setTimeout(resolve, 450)))
      expect(canvas.dataset.coveWheelGestureCaptureActive).toBe('false')
      expect(gap).toBe(0)
    })
  })

  // Guard: a configuration change renders Inner, once.
  it('renders one Inner commit for a settings change', async () => {
    await mount()

    const commits = await innerCommitsFor(() => {
      harnessControls.setSettings?.({ ...DEFAULT_AGENT_SETTINGS, focusNodeTargetZoom: 0.4 })
    })

    expect(commits).toBe(1)
  })

  // Inner is the composition root: what `CanvasEffects` needs reaches it from Inner's props and
  // hooks. Without the focus request every focus-driven navigation would be dead.
  it('hands CanvasEffects the focus request, the zoom and the workspace it was given', async () => {
    await mount()

    expect(effectsProps.last).toMatchObject({
      workspaceId: 'workspace-1',
      focusNodeTargetZoom: DEFAULT_AGENT_SETTINGS.focusNodeTargetZoom,
      isFocusNodeTargetZoomPreviewing: false,
    })
    // Replaced (#821 item 4): the explorer's Space is not Inner's to hand on; CanvasEffects reads it.
    expect(effectsProps.last).not.toHaveProperty('openExplorerSpaceId')
    expect(effectsProps.last?.focusRequest).toBe(FOCUS_REQUEST)
    for (const callback of [
      'expandNode',
      'focusSpaceInViewport',
      'requestNodeDelete',
      'listAgentSessions',
      'abortDragIfGrabbedWindowGone',
      'closeSpaceExplorer',
    ]) {
      expect(effectsProps.last?.[callback], callback).toBeTypeOf('function')
    }
  })

  it("hands CanvasEffects the change path's abort: it ends a node drag whose window is gone", async () => {
    stubOpencoveApi()
    seedWorkspaceCanvasStore({ nodes: ROW() })
    render(<CanvasHarness />)
    await act(async () => {})
    for (let frame = 1; frame <= 3; frame += 1) {
      act(() => {
        reactFlowHandlers.onNodesChange?.([
          { type: 'position', id: 'a', position: { x: frame, y: 30 }, dragging: true },
        ])
      })
    }
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 60))
    })
    expect(canvasProbe.readInteraction?.().nodeDrag.isDragging).toBe(true)

    act(() => {
      ;(effectsProps.last!.abortDragIfGrabbedWindowGone as (nodes: unknown[]) => void)([])
    })

    expect(canvasProbe.readInteraction?.().nodeDrag.isDragging).toBe(false)
  })
})
