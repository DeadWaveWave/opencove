import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CanvasStoreProvider } from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { readWorkspaceDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { WorkspaceCanvasNavigator } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasNavigator'
import { commitCanvasDocument } from '../../../src/contexts/workspace/presentation/renderer/store/workspaceDocumentCommands'
import { seedWorkspaceCanvasStore } from '../../support/workspaceCanvasStoreHarness'

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasMap',
  () => ({ WorkspaceCanvasMap: () => <div data-testid="workspace-minimap" /> }),
)

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasControls',
  () => ({ WorkspaceCanvasControls: () => null }),
)

// S9 of #647: the navigator subscribes to the flag of the document and writes it through the command
// bound to its canvas's workspace. Only whether there is
// anything to map comes from its parent.
describe('WorkspaceCanvasNavigator', () => {
  it('toggles the flag of its workspace once per click and follows the document', () => {
    seedWorkspaceCanvasStore({ workspaceId: 'workspace-1' })
    commitCanvasDocument('workspace-1', document => ({ ...document, isMinimapVisible: true }))

    render(
      <CanvasStoreProvider workspaceId="workspace-1">
        <WorkspaceCanvasNavigator hasWindows />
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
        <WorkspaceCanvasNavigator hasWindows />
      </CanvasStoreProvider>,
    )
    expect(screen.queryByTestId('workspace-minimap')).toBeNull()

    act(() => {
      commitCanvasDocument('workspace-1', document => ({ ...document, isMinimapVisible: true }))
    })

    expect(screen.queryByTestId('workspace-minimap')).not.toBeNull()
  })

  it("shows no map over an empty canvas, and keeps the person's choice", () => {
    seedWorkspaceCanvasStore({ workspaceId: 'workspace-1' })
    commitCanvasDocument('workspace-1', document => ({ ...document, isMinimapVisible: true }))
    render(
      <CanvasStoreProvider workspaceId="workspace-1">
        <WorkspaceCanvasNavigator hasWindows={false} />
      </CanvasStoreProvider>,
    )

    expect(screen.queryByTestId('workspace-minimap')).toBeNull()
    expect((screen.getByTestId('workspace-minimap-toggle') as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(readWorkspaceDocument('workspace-1')?.isMinimapVisible).toBe(true)
  })
})
