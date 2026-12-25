import { act, fireEvent } from '@testing-library/react'
import type { Edge, Node, ReactFlowInstance } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { useWorkspaceCanvasActionBarActions } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasActionBarActions'
import { useWorkspaceCanvasShortcutActions } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useCanvasShortcutActions'
import { useCanvasSelectionCommands } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { renderInCanvasDocument } from '../../support/canvasDocumentHarness'

const canvas = document.createElement('div')
canvas.getBoundingClientRect = () => new DOMRect(100, 50, 800, 600)
const canvasRef = { current: canvas }
const reactFlow = {
  screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x: x * 2, y: y * 2 }),
} as unknown as ReactFlowInstance<Node<TerminalNodeData>, Edge>

function setup() {
  vi.stubGlobal('opencoveApi', { meta: { platform: 'linux' } })
  const createSpaceAtPoint = vi.fn()
  const createSpaceFromSelection = vi.fn()
  const nothing = vi.fn()
  const hook = renderInCanvasDocument(
    () => {
      const create = useWorkspaceCanvasActionBarActions({
        canvasRef,
        reactFlow,
        createAgentAtPoint: nothing,
        createTerminalAtPoint: nothing,
        createNoteAtPoint: nothing,
        createTaskAtPoint: nothing,
        createWebsiteAtPoint: nothing,
        createPluginAtPoint: nothing,
        createSpaceAtPoint,
        createSpaceFromSelection,
        clearTransientUi: nothing,
      })
      useWorkspaceCanvasShortcutActions({
        closeNode: vi.fn(async () => undefined),
        enabled: true,
        workspaceId: 'create-space',
        activeSpaceId: null,
        agentSettings: { ...DEFAULT_AGENT_SETTINGS, keybindings: {} },
        workspacePath: '/tmp/repo',
        canvasRef,
        reactFlow,
        nodeCreation: {
          atViewportCenter: create.createNodeAtViewportCenter,
          createNodeForSession: vi.fn(async () => null),
          createNoteNode: vi.fn(() => null),
        },
        launchAgentAtFlowPosition: vi.fn(async () => undefined),
        activateSpace: nothing,
        setActiveSpaceIdFromNodeNavigation: nothing,
        clearNodeSelection: nothing,
        terminalDisplayMetrics: {} as never,
        camera: {} as never,
      })
      return { create, selection: useCanvasSelectionCommands() }
    },
    { workspaceId: 'create-space' },
  )
  const pressKey = () => fireEvent.keyDown(document.body, { code: 'KeyG', key: 'g', ctrlKey: true })
  const pressTool = () => void hook.result.current.create.createNodeAtViewportCenter('space')
  return { ...hook, createSpaceAtPoint, createSpaceFromSelection, pressKey, pressTool }
}

describe('the New Space tool and its key', () => {
  it.each(['pressTool', 'pressKey'] as const)('%s groups the selected windows', press => {
    const view = setup()
    act(() => view.result.current.selection.setNodeIds(['a', 'b']))

    act(() => void view[press]())

    expect(view.createSpaceFromSelection).toHaveBeenCalledOnce()
    expect(view.createSpaceAtPoint).not.toHaveBeenCalled()
  })

  it.each(['pressTool', 'pressKey'] as const)(
    '%s makes an empty Space in the centre of the view when no window is selected',
    press => {
      const view = setup()

      act(() => void view[press]())

      expect(view.createSpaceAtPoint).toHaveBeenCalledExactlyOnceWith({ x: 1000, y: 700 })
      expect(view.createSpaceFromSelection).not.toHaveBeenCalled()
    },
  )

  it('dropped on the canvas, the tool places an empty Space there, whatever is selected', () => {
    const view = setup()
    act(() => view.result.current.selection.setNodeIds(['a']))

    act(() => void view.result.current.create.createNodeAtPoint('space', { x: 10, y: 20 }))

    expect(view.createSpaceAtPoint).toHaveBeenCalledExactlyOnceWith({ x: 20, y: 40 })
    expect(view.createSpaceFromSelection).not.toHaveBeenCalled()
  })
})
