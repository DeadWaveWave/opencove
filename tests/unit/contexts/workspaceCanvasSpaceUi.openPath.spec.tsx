import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useWorkspaceCanvasSpaceUi } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useSpaceUi'
import { createCanvasDocumentHarness } from '../../support/canvasDocumentHarness'
import {
  CANVAS_STORE_TEST_WORKSPACE_ID,
  CanvasStoreTestProvider,
} from '../../support/canvasStoreTestHarness'
import type { WorkspaceSpaceState } from '../../../src/contexts/workspace/presentation/renderer/types'

const SPACE: WorkspaceSpaceState = {
  id: 'space-1',
  name: 'Space 1',
  directoryPath: '/work/app',
  targetMountId: null,
  labelColor: null,
  nodeIds: [],
  rect: null,
}

function HookHost(): React.JSX.Element {
  const ui = useWorkspaceCanvasSpaceUi({
    workspacePath: '/work',
    handlePaneClick: () => undefined,
    handlePaneContextMenu: () => undefined,
    handleNodeContextMenu: () => undefined,
    handleSelectionContextMenu: () => undefined,
  })

  return (
    <div>
      <button
        type="button"
        data-testid="open-builtin"
        onClick={() => void ui.openSpacePath('space-1', 'finder')}
      />
      <button
        type="button"
        data-testid="open-custom"
        onClick={() => void ui.openSpacePath('space-1', 'custom:rider')}
      />
    </div>
  )
}

describe('opening a Space folder (what the renderer sends to Main)', () => {
  const openPath = vi.fn(async () => undefined)

  beforeEach(() => {
    openPath.mockClear()
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: { workspace: { openPath } },
    })
  })

  afterEach(() => {
    delete (window as { opencoveApi?: unknown }).opencoveApi
  })

  function mountWith(space: WorkspaceSpaceState) {
    createCanvasDocumentHarness({ workspaceId: CANVAS_STORE_TEST_WORKSPACE_ID, spaces: [space] })
    render(
      <CanvasStoreTestProvider>
        <HookHost />
      </CanvasStoreTestProvider>,
    )
  }

  it('sends nothing but the path and the opener for a built-in opener, as before', async () => {
    mountWith({ ...SPACE, targetMountId: 'mount-1' })

    fireEvent.click(screen.getByTestId('open-builtin'))

    await waitFor(() => expect(openPath).toHaveBeenCalledTimes(1))
    expect(openPath).toHaveBeenCalledWith({ path: '/work/app', openerId: 'finder' })
  })

  it('sends the project root and a null mount for a custom target of a Space without a mount', async () => {
    mountWith(SPACE)

    fireEvent.click(screen.getByTestId('open-custom'))

    await waitFor(() => expect(openPath).toHaveBeenCalledTimes(1))
    expect(openPath).toHaveBeenCalledWith({
      path: '/work/app',
      openerId: 'custom:rider',
      projectRoot: '/work',
      mountId: null,
    })
  })

  it('sends the mount of the Space, so that Main can refuse a remote one', async () => {
    mountWith({ ...SPACE, targetMountId: 'mount-1' })

    fireEvent.click(screen.getByTestId('open-custom'))

    await waitFor(() => expect(openPath).toHaveBeenCalledTimes(1))
    expect(openPath).toHaveBeenCalledWith({
      path: '/work/app',
      openerId: 'custom:rider',
      projectRoot: '/work',
      mountId: 'mount-1',
    })
  })
})
