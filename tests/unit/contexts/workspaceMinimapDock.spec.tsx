import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CanvasStoreProvider } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { readWorkspaceDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { WorkspaceMinimapDock } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceMinimapDock'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

vi.mock('@xyflow/react', () => ({
  MiniMap: () => <div data-testid="workspace-minimap" />,
  useReactFlow: () => ({ setCenter: vi.fn(), getZoom: vi.fn(() => 1) }),
}))

// S9 of #647: the dock subscribes to the flag of the document and writes it through the command
// bound to its canvas's workspace. It takes no prop.
describe('WorkspaceMinimapDock', () => {
  it('toggles the flag of its workspace once per click and follows the document', () => {
    seedWorkspaceCanvasStore({ workspaceId: 'workspace-1' })
    commitCanvasDocument('workspace-1', document => ({ ...document, isMinimapVisible: true }))

    render(
      <CanvasStoreProvider workspaceId="workspace-1">
        <WorkspaceMinimapDock />
      </CanvasStoreProvider>,
    )
    expect(screen.queryByTestId('workspace-minimap')).not.toBeNull()

    fireEvent.click(screen.getByTestId('workspace-minimap-toggle'))

    expect(readWorkspaceDocument('workspace-1')?.isMinimapVisible).toBe(false)
    expect(screen.queryByTestId('workspace-minimap')).toBeNull()

    fireEvent.click(screen.getByTestId('workspace-minimap-toggle'))
    expect(readWorkspaceDocument('workspace-1')?.isMinimapVisible).toBe(true)
    expect(screen.queryByTestId('workspace-minimap')).not.toBeNull()
  })

  it('shows a flag written from elsewhere, such as the shell toggle or a sync', () => {
    seedWorkspaceCanvasStore({ workspaceId: 'workspace-1' })
    render(
      <CanvasStoreProvider workspaceId="workspace-1">
        <WorkspaceMinimapDock />
      </CanvasStoreProvider>,
    )
    expect(screen.queryByTestId('workspace-minimap')).toBeNull()

    act(() => {
      commitCanvasDocument('workspace-1', document => ({ ...document, isMinimapVisible: true }))
    })

    expect(screen.queryByTestId('workspace-minimap')).not.toBeNull()
  })
})
