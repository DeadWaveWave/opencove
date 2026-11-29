import React from 'react'
import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { WorkspaceCanvasView } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/WorkspaceCanvasView'
import {
  renderWithCanvasStore,
  CANVAS_STORE_TEST_WORKSPACE_ID,
} from '../../support/canvasStoreTestHarness'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'

const seen = vi.hoisted(() => ({ defaultViewports: [] as unknown[] }))

vi.mock('@xyflow/react', () => {
  return {
    Background: () => null,
    Controls: () => null,
    useReactFlow: () => ({ fitView: vi.fn(), fitBounds: vi.fn() }),
    useStoreApi: () => ({
      setState: vi.fn(),
      getState: vi.fn(() => ({ transform: [0, 0, 1] })),
      subscribe: vi.fn(() => () => undefined),
    }),
    useStore: (selector: (state: unknown) => unknown) => selector({ transform: [0, 0, 1] }),
    ReactFlow: ({
      children,
      defaultViewport,
    }: {
      children?: React.ReactNode
      defaultViewport?: unknown
    }) => {
      seen.defaultViewports.push(defaultViewport)
      return <div data-testid="workspace-react-flow">{children}</div>
    },
    SelectionMode: {
      Partial: 'partial',
    },
    PanOnScrollMode: {
      Free: 'free',
    },
    BackgroundVariant: {
      Dots: 'dots',
    },
  }
})

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceContextMenu',
  () => {
    return {
      WorkspaceContextMenu: ({ contextMenu }: { contextMenu: unknown }) => {
        if (!contextMenu) {
          return null
        }

        return (
          <div className="workspace-context-menu">
            <button type="button" data-testid="workspace-context-menu-button">
              Menu
            </button>
          </div>
        )
      },
    }
  },
)

// Window signals subscribe to the PTY event hub, which this view test does not provide.
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/windowSignals/WorkspaceWindowSignals',
  () => ({ WorkspaceWindowSignals: () => null }),
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceSwitcher',
  () => {
    return {
      WorkspaceSpaceSwitcher: () => <input data-testid="workspace-dummy-input" />,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceMinimapDock',
  () => {
    return {
      WorkspaceMinimapDock: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSelectionDraftOverlay',
  () => {
    return {
      WorkspaceSelectionDraftOverlay: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSnapGuidesOverlay',
  () => {
    return {
      WorkspaceSnapGuidesOverlay: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceActionMenu',
  () => {
    return {
      WorkspaceSpaceActionMenu: ({ menu }: { menu: unknown }) =>
        menu ? <div className="workspace-context-menu" data-testid="space-action-menu" /> : null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceRegionsOverlay',
  () => {
    return {
      WorkspaceSpaceRegionsOverlay: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/TaskEditorWindow',
  () => {
    return {
      TaskEditorWindow: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/NodeDeleteConfirmationWindow',
  () => {
    return {
      NodeDeleteConfirmationWindow: () => null,
    }
  },
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceWorktreeWindow',
  () => {
    return {
      SpaceWorktreeWindow: () => null,
    }
  },
)

function createBaseProps(
  overrides: Partial<React.ComponentProps<typeof WorkspaceCanvasView>> = {},
): React.ComponentProps<typeof WorkspaceCanvasView> {
  const canvasRef = React.createRef<HTMLDivElement>()

  return {
    workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
    isCanvasWheelGestureCaptureActive: false,
    canvasRef,
    resolvedCanvasInputMode: 'mouse',
    onCanvasClick: () => undefined,
    handleCanvasPointerDownCapture: () => undefined,
    handleCanvasPointerMoveCapture: () => undefined,
    handleCanvasPointerUpCapture: () => undefined,
    handleCanvasDoubleClickCapture: () => undefined,
    handleCanvasWheelCapture: () => undefined,
    nodes: [],
    edges: [],
    nodeTypes: {},
    onNodesChange: () => undefined,
    onPaneClick: () => undefined,
    onPaneContextMenu: () => undefined,
    onNodeClick: () => undefined,
    onNodeContextMenu: () => undefined,
    onSelectionContextMenu: () => undefined,
    onNodeDragStart: () => undefined,
    onSelectionDragStart: () => undefined,
    onNodeDragStop: () => undefined,
    onSelectionDragStop: () => undefined,
    isTrackpadCanvasMode: false,
    useManualCanvasWheelGestures: false,
    spaceVisuals: [],
    spaceFramePreview: null,
    handleSpaceDragHandlePointerDown: () => undefined,
    commitSpaceRename: () => undefined,
    activateSpaceTitle: () => undefined,
    selectedNodeCount: 0,
    isMinimapVisible: false,
    minimapNodeColor: () => '#000000',
    onMinimapVisibilityChange: () => undefined,
    spaces: [],
    activateSpace: () => undefined,
    activateAllSpaces: () => undefined,
    createTerminalNode: async () => undefined,
    createNoteNodeFromContextMenu: () => undefined,
    arrangeAll: () => undefined,
    arrangeCanvas: () => undefined,
    arrangeInSpace: () => undefined,
    createTaskFromContextMenu: () => undefined,
    openAgentLauncher: () => undefined,
    createSpaceFromSelectedNodes: () => undefined,
    clearNodeSelection: () => undefined,
    canConvertSelectedNoteToTask: false,
    isConvertSelectedNoteToTaskDisabled: false,
    convertSelectedNoteToTask: () => undefined,
    taskTitleProviderLabel: '',
    taskTitleModelLabel: '',
    taskTagOptions: [],
    closeTaskEditor: () => undefined,
    generateTaskEditorTitle: async () => undefined,
    saveTaskEdits: async () => undefined,
    confirmNodeDelete: async () => undefined,
    agentSettings: DEFAULT_AGENT_SETTINGS,
    workspacePath: '/tmp',
    openSpaceActionMenu: () => undefined,
    copySpacePath: () => undefined,
    openSpacePath: () => undefined,
    spaceWorktreeOperations: [],
    worktreesRoot: '',
    openSpaceCreateWorktree: () => undefined,
    openSpaceArchive: () => undefined,
    closeSpaceWorktree: () => undefined,
    setSpaceWorktreeOperationPhase: () => undefined,
    updateSpaceDirectory: () => undefined,
    getSpaceBlockingNodes: () => ({ agentNodeIds: [], terminalNodeIds: [] }),
    closeNodesById: async () => undefined,
    ...overrides,
  } as unknown as React.ComponentProps<typeof WorkspaceCanvasView>
}

describe('the view reads defaultViewport from the document once (S8 PR 3)', () => {
  it('hands React Flow the committed camera of the workspace, and keeps it across a commit', async () => {
    seen.defaultViewports.length = 0
    const ws = (viewport: { x: number; y: number; zoom: number }) => ({
      id: CANVAS_STORE_TEST_WORKSPACE_ID,
      name: 'w',
      path: '/tmp/w',
      worktreesRoot: '',
      nodes: [],
      spaces: [],
      activeSpaceId: null,
      spaceArchiveRecords: [],
      viewport,
      isMinimapVisible: false,
    })
    useAppStore.setState({
      workspaces: [ws({ x: -321, y: 54, zoom: 0.8 })],
      activeWorkspaceId: CANVAS_STORE_TEST_WORKSPACE_ID,
    })
    const view = renderWithCanvasStore(<WorkspaceCanvasView {...createBaseProps()} />)
    await act(async () => {})
    expect(seen.defaultViewports.at(-1)).toEqual({ x: -321, y: 54, zoom: 0.8 })

    act(() => {
      useAppStore.setState({ workspaces: [ws({ x: 5, y: 6, zoom: 1.5 })] })
    })
    view.rerender(<WorkspaceCanvasView {...createBaseProps()} />)
    expect(seen.defaultViewports.at(-1)).toEqual({ x: -321, y: 54, zoom: 0.8 })
    useAppStore.setState(useAppStore.getInitialState(), true)
  })
})

// The drag-surface CSS of selected windows keys on this attribute of the view root (S9 of #647:
// the mode is the selection slice's, and a new store starts with it off).
describe('the view root carries the drag-surface mode of the selection', () => {
  it('follows the slice: off, on with a selection that sets it, off after a clear', async () => {
    const view = renderWithCanvasStore(<WorkspaceCanvasView {...createBaseProps()} />)
    await act(async () => {})
    const root = () => document.querySelector('.workspace-canvas')
    expect(root()?.getAttribute('data-cove-drag-surface-selection-mode')).toBe('false')

    act(() => view.selection.select({ nodeIds: ['a', 'b'], spaceIds: [], dragSurfaceMode: true }))
    expect(root()?.getAttribute('data-cove-drag-surface-selection-mode')).toBe('true')

    act(() => view.selection.clear())
    expect(root()?.getAttribute('data-cove-drag-surface-selection-mode')).toBe('false')
  })
})
