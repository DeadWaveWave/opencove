import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { useWorkspaceCanvasShortcutActions } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasShortcutActions'
import { useReadCanvasUi } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import {
  createCanvasDocumentHarness,
  renderInCanvasDocument,
} from '../../support/canvasDocumentHarness'
import { createSpace } from '../../support/canvasSelectionFixtures'

// S9 of #647, the product question: the keyboard "next Space" cursor is per workspace. It lives in
// the canvas store's `ui` slice, so a workspace switch gives the new workspace an empty one, and
// an id from another workspace never names a Space here. Before, one ref of the canvas state kept
// the last Space navigated across every switch.

const translation = vi.hoisted(() => ({ t: (key: string) => key }))
vi.mock('@app/renderer/i18n', () => ({ useTranslation: () => translation }))
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSelectNode',
  () => ({ useWorkspaceCanvasSelectNode: () => vi.fn() }),
)

const WORKSPACE_A = 'workspace-a'
const WORKSPACE_B = 'workspace-b'

// None holds the centre of the default viewport (720, 450), so a navigation starts from the
// viewport's centre unless a cursor names a Space. `near` and `far` both reach into the middle
// 40% of the viewport, where a cursor counts; `far` lies right of `near`.
const spaces = () => [
  createSpace('near', { x: 0, y: 0, width: 500, height: 900 }),
  createSpace('far', { x: 900, y: 0, width: 500, height: 900 }),
  createSpace('beyond', { x: 1500, y: 0, width: 300, height: 900 }),
]

let shown = WORKSPACE_A
let listener: (event: unknown) => void = () => undefined

beforeEach(() => {
  shown = WORKSPACE_A
  vi.stubGlobal('opencoveApi', {
    meta: { platform: 'darwin' },
    lifecycle: {
      onApplicationShortcut: (handler: typeof listener) => {
        listener = handler
        return () => undefined
      },
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function mount() {
  createCanvasDocumentHarness({ workspaceId: WORKSPACE_A, spaces: spaces() })
  useAppStore.setState(state => ({
    workspaces: [
      ...state.workspaces,
      { ...state.workspaces[0], id: WORKSPACE_B, nodes: [], spaces: spaces() },
    ],
  }))
  const canvas = document.createElement('div')
  document.body.append(canvas)
  const activateSpace = vi.fn()
  // What Inner passed on the base: one ref for the whole canvas, which survives every switch.
  const spaceNavigationAnchorIdRef = { current: null }
  const params = {
    closeNode: vi.fn(async () => undefined),
    enabled: true,
    workspaceId: 'workspace',
    activeSpaceId: null,
    agentSettings: {
      ...DEFAULT_AGENT_SETTINGS,
      disableAppShortcutsWhenTerminalFocused: false,
      keybindings: {},
    },
    workspacePath: '/tmp/repo',
    canvasRef: { current: canvas },
    reactFlow: {
      screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
      setCenter: vi.fn(),
      setViewport: vi.fn(),
    },
    spaceNavigationAnchorIdRef,
    nodeCreation: { createNodeForSession: vi.fn(), createNoteNode: vi.fn() },
    launchAgentAtFlowPosition: vi.fn(),
    createSpaceFromSelectedNodes: vi.fn(),
    activateSpace,
    setActiveSpaceIdFromNodeNavigation: vi.fn(),
    clearNodeSelection: vi.fn(),
    terminalDisplayMetrics: {},
  }
  const view = renderInCanvasDocument(
    () => {
      useWorkspaceCanvasShortcutActions(params as never)
      return useReadCanvasUi()
    },
    { workspaceId: () => shown },
  )
  const navigateRight = () =>
    act(() => {
      canvas.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'ArrowRight',
          code: 'ArrowRight',
          metaKey: true,
          altKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      )
    })
  const show = (workspaceId: string) =>
    act(() => {
      shown = workspaceId
      useAppStore.setState({ activeWorkspaceId: workspaceId })
      view.rerender()
    })
  return { activateSpace, navigateRight, show, view }
}

describe('the Space navigation cursor', () => {
  it('continues from the Space it last navigated to', () => {
    const { activateSpace, navigateRight } = mount()

    navigateRight()
    navigateRight()

    expect(activateSpace.mock.calls.map(([id]) => id)).toEqual(['far', 'beyond'])
  })

  it('starts from the camera in a workspace that was just switched to', () => {
    const { activateSpace, navigateRight, show } = mount()
    navigateRight()
    activateSpace.mockClear()

    show(WORKSPACE_B)
    navigateRight()

    expect(activateSpace).toHaveBeenCalledExactlyOnceWith('far')
  })

  it('starts fresh when it returns to the workspace it left', () => {
    const { activateSpace, navigateRight, show } = mount()
    navigateRight()
    activateSpace.mockClear()

    show(WORKSPACE_B)
    show(WORKSPACE_A)
    navigateRight()

    expect(activateSpace).toHaveBeenCalledExactlyOnceWith('far')
  })

  it('keeps the cursor in the ui slice of the workspace it belongs to', () => {
    const { navigateRight, show, view } = mount()
    navigateRight()
    expect(view.result.current().spaceNavigationAnchorId).toBe('far')

    show(WORKSPACE_B)

    expect(view.result.current().spaceNavigationAnchorId).toBeNull()
  })
})
