import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceSpaceState } from '@contexts/workspace/presentation/renderer/types'
import { WorkspaceCanvasActionBar } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasActionBar'
import { WorkspaceCanvasTopOverlays } from '@contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasTopOverlays'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import '@app/renderer/shell/store/useAppStore'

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
          <WorkspaceCanvasTopOverlays
            spaces={[pinnedSpace('pinned')]}
            usedLabelColors={[]}
            activeLabelColorFilter={null}
            onToggleLabelColorFilter={vi.fn()}
            selectedNodeCount={0}
          />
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
  const renderBar = () => {
    const commands = createCanvasCommandsStub()
    render(
      <CanvasStoreTestProvider>
        <CanvasCommandsProvider commands={commands}>
          <WorkspaceCanvasActionBar
            canvasRef={{ current: document.createElement('div') }}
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
})
