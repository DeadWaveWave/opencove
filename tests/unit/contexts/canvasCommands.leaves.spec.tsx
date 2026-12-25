import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { WorkspaceSpaceState } from '@contexts/workspace/presentation/renderer/types'
import { WorkspaceCanvasActionBar } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasActionBar'
import { WorkspaceSelectionBar } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSelectionBar'
import { WorkspaceCanvasTopOverlays } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasTopOverlays'
import { createRowNodes, createSpace } from '../../support/canvasSelectionFixtures'
import {
  CanvasStoreTestProvider,
  renderWithCanvasStore,
} from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'

// S9 of #647, PR 5 (Decision 3): the chrome of the canvas reads its actions from the canvas
// commands in context. Each leaf below is rendered with stub commands and no callback props, and
// its gesture must reach the command of its family.

const pinnedSpace = (id: string): WorkspaceSpaceState => ({
  id,
  name: id,
  directoryPath: '/tmp',
  targetMountId: null,
  parentSpaceId: null,
  pinned: true,
  sortOrder: 0,
  labelColor: null,
  nodeIds: [],
  rect: null,
})

describe('the top overlays act through the commands of the spaces family', () => {
  const renderOverlays = () => {
    const commands = createCanvasCommandsStub()
    render(
      <CanvasStoreTestProvider>
        <CanvasCommandsProvider commands={commands}>
          <WorkspaceCanvasTopOverlays spaces={[pinnedSpace('pinned')]} />
        </CanvasCommandsProvider>
      </CanvasStoreTestProvider>,
    )
    return commands
  }

  it('activates a Space and all Spaces', () => {
    const commands = renderOverlays()

    fireEvent.click(screen.getByTestId('workspace-space-switch-pinned'))
    fireEvent.click(screen.getByTestId('workspace-space-switch-all'))

    expect(commands.spaces.activate).toHaveBeenCalledWith('pinned')
    expect(commands.spaces.activateAll).toHaveBeenCalledTimes(1)
  })

  it('opens the Space context menu from a pill', () => {
    const commands = renderOverlays()

    fireEvent.contextMenu(screen.getByTestId('workspace-space-switch-pinned'), {
      clientX: 42,
      clientY: 64,
    })

    expect(commands.spaces.openContextMenu).toHaveBeenCalledWith('pinned', { x: 42, y: 64 })
  })
})

describe('the action bar acts through the commands of the create family', () => {
  const canvasElement = document.createElement('div')
  const { elementFromPoint } = document
  afterEach(() => {
    document.elementFromPoint = elementFromPoint
    canvasElement.remove()
  })

  const renderBar = () => {
    const commands = createCanvasCommandsStub()
    render(
      <CanvasStoreTestProvider>
        <CanvasCommandsProvider commands={commands}>
          <WorkspaceCanvasActionBar
            canvasRef={{ current: canvasElement }}
            defaultAgentProvider="codex"
          />
        </CanvasCommandsProvider>
      </CanvasStoreTestProvider>,
    )
    return commands
  }

  it('creates at the centre from the keyboard', () => {
    const commands = renderBar()

    fireEvent.keyDown(screen.getByTestId('workspace-canvas-action-bar-new-note'), { key: 'Enter' })

    expect(commands.create.atViewportCenter).toHaveBeenCalledWith('note')
  })

  it('clears the transient UI when a gesture starts', () => {
    const commands = renderBar()

    fireEvent.pointerDown(screen.getByTestId('workspace-canvas-action-bar-new-terminal'), {
      button: 0,
      pointerId: 1,
    })

    expect(commands.create.clearTransientUi).toHaveBeenCalledTimes(1)
  })

  const press = (testId: string, from: { x: number; y: number }, to: { x: number; y: number }) => {
    const button = screen.getByTestId(testId)
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: from.x, clientY: from.y })
    fireEvent.pointerMove(button, { pointerId: 1, clientX: to.x, clientY: to.y })
    return {
      release: () => fireEvent.pointerUp(button, { pointerId: 1, clientX: to.x, clientY: to.y }),
    }
  }

  it('creates at the centre on a press, and where a dragged tool is dropped', () => {
    const commands = renderBar()
    const canvas = document.body.appendChild(canvasElement)
    document.elementFromPoint = () => canvas

    press('workspace-canvas-action-bar-new-task', { x: 5, y: 5 }, { x: 7, y: 6 }).release()
    expect(commands.create.atViewportCenter).toHaveBeenCalledWith('task')
    expect(commands.create.atPoint).not.toHaveBeenCalled()

    const drag = press('workspace-canvas-action-bar-new-note', { x: 5, y: 5 }, { x: 300, y: 200 })
    expect(screen.queryByTestId('workspace-canvas-action-bar-drop-preview')).not.toBeNull()
    drag.release()
    expect(commands.create.atPoint).toHaveBeenCalledWith('note', { x: 300, y: 200 })
    expect(screen.queryByTestId('workspace-canvas-action-bar-drop-preview')).toBeNull()
  })

  // The browser sends the last move right before the release, in one task: nothing renders between.
  it('drops a tool that was flicked onto the canvas where it was let go', () => {
    const commands = renderBar()
    const canvas = document.body.appendChild(canvasElement)
    document.elementFromPoint = () => canvas
    const button = screen.getByTestId('workspace-canvas-action-bar-new-note')
    fireEvent.pointerDown(button, { button: 0, pointerId: 1, clientX: 5, clientY: 5 })

    act(() => {
      for (const type of ['pointermove', 'pointerup']) {
        button.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, clientX: 300, clientY: 200 }),
        )
      }
    })

    expect(commands.create.atPoint).toHaveBeenCalledWith('note', { x: 300, y: 200 })
    expect(commands.create.atViewportCenter).not.toHaveBeenCalled()
  })

  it('creates nothing when the tool is dropped off the canvas or Escape ends the drag', () => {
    const commands = renderBar()
    document.elementFromPoint = () => document.body

    press('workspace-canvas-action-bar-new-note', { x: 5, y: 5 }, { x: 300, y: 200 }).release()

    document.elementFromPoint = () => canvasElement
    const drag = press('workspace-canvas-action-bar-new-note', { x: 5, y: 5 }, { x: 300, y: 200 })
    fireEvent.keyDown(window, { key: 'Escape' })
    drag.release()

    expect(commands.create.atPoint).not.toHaveBeenCalled()
    expect(commands.create.atViewportCenter).not.toHaveBeenCalled()
  })

  // Website windows are an experiment that is off until you turn it on.
  it('has a website tool only while website windows are on', () => {
    const { agentSettings } = useAppStore.getState()
    const turnWebsites = (enabled: boolean) =>
      act(() => {
        const websiteWindowPolicy = { ...agentSettings.websiteWindowPolicy, enabled }
        useAppStore.setState({ agentSettings: { ...agentSettings, websiteWindowPolicy } })
      })
    const websiteTool = () => screen.queryByTestId('workspace-canvas-action-bar-new-website')
    try {
      turnWebsites(false)
      renderBar()
      expect(websiteTool()).toBeNull()
      turnWebsites(true)
      expect(websiteTool()).toBeInTheDocument()
    } finally {
      act(() => useAppStore.setState({ agentSettings }))
    }
  })

  it('is one tab stop whose arrow keys, Home and End move between the tools', () => {
    renderBar()
    const toolbar = screen.getByTestId('workspace-canvas-action-bar')
    const tool = (kind: string) => screen.getByTestId(`workspace-canvas-action-bar-new-${kind}`)
    expect(toolbar.querySelectorAll('[tabindex="0"]')).toHaveLength(1)

    tool('agent').focus()
    fireEvent.keyDown(tool('agent'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tool('terminal'))
    fireEvent.keyDown(tool('terminal'), { key: 'End' })
    expect(document.activeElement).toBe(tool('space'))
    fireEvent.keyDown(tool('space'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tool('agent'))
    expect(toolbar.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
  })
})

describe('the selection bar acts on the selected windows and Spaces', () => {
  const NODES = createRowNodes(['a', 'b', 'c', 'in-1', 'in-2'])
  const SPACES = [
    createSpace('full', { x: 0, y: 900, width: 900, height: 400 }, ['in-1', 'in-2']),
    createSpace('empty', { x: 0, y: 1900, width: 900, height: 400 }),
  ]
  const renderSelectionBar = (selected: { nodeIds?: string[]; spaceIds?: string[] }) => {
    const commands = createCanvasCommandsStub()
    const { selection } = renderWithCanvasStore(
      <CanvasCommandsProvider commands={commands}>
        <WorkspaceSelectionBar nodes={NODES} spaces={SPACES} />
      </CanvasCommandsProvider>,
    )
    act(() => selection.select({ nodeIds: [], spaceIds: [], ...selected }))
    return commands
  }

  it('says how many windows are selected and arranges, closes or releases them', () => {
    const commands = renderSelectionBar({ nodeIds: ['a', 'b', 'c'] })
    expect(screen.getByRole('status').textContent).toMatch(/^3 \S+$/)

    fireEvent.click(screen.getByTestId('workspace-selection-bar-arrange'))
    fireEvent.click(screen.getByTestId('workspace-selection-bar-close'))
    fireEvent.click(screen.getByTestId('workspace-selection-bar-clear'))

    expect(commands.arrange.selection).toHaveBeenCalledTimes(1)
    expect(commands.selection.requestClose).toHaveBeenCalledTimes(1)
    expect(commands.selection.clear).toHaveBeenCalledTimes(1)
  })

  it('labels them with a colour and closes its menu', async () => {
    const commands = renderSelectionBar({ nodeIds: ['a', 'b', 'c'] })

    fireEvent.click(screen.getByTestId('workspace-selection-bar-color'))
    fireEvent.click(await screen.findByTestId('workspace-selection-label-color-blue'))

    expect(commands.selection.setLabelColorOverride).toHaveBeenCalledWith('blue')
    expect(screen.queryByTestId('workspace-selection-bar-color-menu')).toBeNull()
  })

  it('names the Spaces and the windows, and offers only what works for a Space', async () => {
    const commands = renderSelectionBar({ nodeIds: ['a'], spaceIds: ['full', 'empty'] })
    expect(screen.getByRole('status').textContent).toMatch(/^2 .+ · 1 .+$/)
    expect(screen.queryByTestId('workspace-selection-bar-close')).toBeNull()

    fireEvent.click(screen.getByTestId('workspace-selection-bar-arrange'))
    expect(commands.arrange.selection).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByTestId('workspace-selection-bar-color'))
    fireEvent.click(await screen.findByTestId('workspace-selection-label-color-none'))
    expect(commands.selection.setLabelColorOverride).toHaveBeenCalledWith('none')
    fireEvent.click(screen.getByTestId('workspace-selection-bar-color'))
    await screen.findByTestId('workspace-selection-label-color-blue')
    expect(screen.queryByTestId('workspace-selection-label-color-auto-inherit')).toBeNull()
  })

  it.each([
    ['one window', { nodeIds: ['a'] }],
    ['an empty Space', { spaceIds: ['empty'] }],
  ])('stays away for %s, which has its own controls', (_name, selected) => {
    renderSelectionBar(selected)
    expect(screen.queryByTestId('workspace-selection-bar')).toBeNull()
  })

  it('is there for one Space that holds several windows', () => {
    renderSelectionBar({ spaceIds: ['full'] })
    expect(screen.getByRole('status').textContent).toMatch(/^1 \S+( \S+)?$/)
  })
})
