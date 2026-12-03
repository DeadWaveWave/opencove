import React from 'react'
import { act, fireEvent, render } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import { WorkspaceSpaceQuickPreview } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceQuickPreview'
import {
  useCanvasUiCommands,
  useReadCanvasUi,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'

// #821 item 4: the preview leaf subscribes to the preview and runs the listeners that dismiss it
// (they ran in the explorer hook before, with the preview as state of `WorkspaceCanvasInner`).

vi.mock('@app/renderer/i18n', () => {
  const translation = { t: (key: string) => key }
  return { useTranslation: () => translation }
})

let ui: ReturnType<typeof useCanvasUiCommands>
let readUi: ReturnType<typeof useReadCanvasUi>
function Probe(): null {
  ui = useCanvasUiCommands()
  readUi = useReadCanvasUi()
  return null
}

const PREVIEW = {
  spaceId: 'space-1',
  mountId: null,
  uri: 'file:///tmp/a.txt',
  title: 'a.txt',
  kind: 'document',
  rect: { x: 0, y: 0, width: 100, height: 80 },
  createAnchor: { x: 0, y: 0 },
} as const

function mountWithPreview() {
  const commands = createCanvasCommandsStub({
    explorer: { dismissQuickPreview: () => ui.setQuickPreview(null) },
  })
  const view = render(
    <CanvasStoreTestProvider>
      <Probe />
      <ReactFlowProvider>
        <CanvasCommandsProvider commands={commands}>
          <div className="workspace-space-explorer__entry" data-testid="entry" />
          <div data-testid="outside" />
          <WorkspaceSpaceQuickPreview />
        </CanvasCommandsProvider>
      </ReactFlowProvider>
    </CanvasStoreTestProvider>,
  )
  act(() => {
    ui.openExplorer('space-1')
    ui.setQuickPreview({ ...PREVIEW })
  })
  return view
}

describe('the quick preview leaf', () => {
  it('shows the preview the store holds, and nothing without one', () => {
    const { queryByTestId } = mountWithPreview()
    expect(queryByTestId('workspace-space-quick-preview')).not.toBeNull()

    act(() => ui.setQuickPreview(null))

    expect(queryByTestId('workspace-space-quick-preview')).toBeNull()
  })

  it('dismisses the preview on Escape', () => {
    mountWithPreview()

    fireEvent.keyDown(window, { key: 'Escape' })

    expect(readUi().quickPreview).toBeNull()
    expect(readUi().explorerSpaceId).toBe('space-1')
  })

  it('dismisses the preview on a pointer down outside it', () => {
    const { getByTestId } = mountWithPreview()

    fireEvent.pointerDown(getByTestId('outside'))

    expect(readUi().quickPreview).toBeNull()
  })

  it('keeps the preview on a pointer down inside it or on an explorer entry', () => {
    const { getByTestId } = mountWithPreview()

    fireEvent.pointerDown(getByTestId('workspace-space-quick-preview'))
    fireEvent.pointerDown(getByTestId('entry'))

    expect(readUi().quickPreview).not.toBeNull()
  })
})
