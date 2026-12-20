// S9 of #647: the Space's drag surface is drawn from the selection slice's mode.
import React from 'react'
import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { renderWithCanvasStore } from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'
import { WorkspaceSpaceRegionsOverlay } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceRegionsOverlay'
import '@app/renderer/shell/store/useAppStore'

vi.mock('@xyflow/react', () => {
  return {
    ViewportPortal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useReactFlow: () => ({
      screenToFlowPosition: ({ x, y }: { x: number; y: number }) => ({ x, y }),
      getZoom: () => 1,
    }),
    useStore: (selector: (state: unknown) => unknown) => selector({}),
  }
})

const SPACE_ID = 'space-1'

describe('the Space overlay reads the drag-surface mode of the selection slice', () => {
  it('draws the Space drag surface only for a selected Space while the mode is on', () => {
    const { selection } = renderWithCanvasStore(
      <CanvasCommandsProvider commands={createCanvasCommandsStub()}>
        <WorkspaceSpaceRegionsOverlay
          workspacePath="/tmp"
          spaceVisuals={[
            {
              id: SPACE_ID,
              name: 'Infra',
              directoryPath: '/tmp',
              targetMountId: null,
              parentSpaceId: null,
              boundary: null,
              sortOrder: 0,
              labelColor: null,
              rect: { x: 0, y: 0, width: 200, height: 160 },
              hasExplicitRect: true,
            },
          ]}
          spaceFramePreview={null}
        />
      </CanvasCommandsProvider>,
    )
    const surface = () =>
      document.querySelector(`[data-testid="workspace-space-drag-surface-${SPACE_ID}"]`)
    act(() => selection.setSpaceIds([SPACE_ID]))
    expect(surface()).toBeNull()
    act(() => selection.setSpaceIds([SPACE_ID], { dragSurfaceMode: true }))
    expect(surface()).not.toBeNull()
    act(() => selection.clear())
    expect(surface()).toBeNull()
  })
})
