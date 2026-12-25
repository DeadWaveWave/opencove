import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { ReactFlowProvider } from '@xyflow/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { KeybindingOverrides } from '../../../src/contexts/settings/domain/keybindings'
import { useAppStore } from '../../../src/app/renderer/shell/store/useAppStore'
import { CanvasCommandsContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands.context'
import type { CanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import { WorkspaceCanvasControls } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasControls'

const zoomToFit = vi.fn()
const commands = { camera: { zoomToFit } } as unknown as CanvasCommands

function renderControls(keybindings: KeybindingOverrides = {}): HTMLElement {
  useAppStore.setState({ agentSettings: { ...DEFAULT_AGENT_SETTINGS, keybindings } })
  render(
    <ReactFlowProvider>
      <CanvasStoreTestProvider>
        <CanvasCommandsContext.Provider value={commands}>
          <WorkspaceCanvasControls />
        </CanvasCommandsContext.Provider>
      </CanvasStoreTestProvider>
    </ReactFlowProvider>,
  )
  return screen.getByRole('button', { name: 'Zoom to Fit' })
}

describe('the fit button', () => {
  beforeEach(() => {
    zoomToFit.mockClear()
  })

  it('runs the command of the shortcut, which goes back the second time', () => {
    const button = renderControls()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(zoomToFit).toHaveBeenCalledTimes(2)
  })

  it('takes a double-click for one press', () => {
    const button = renderControls()
    fireEvent.click(button, { detail: 1 })
    fireEvent.click(button, { detail: 2 })
    expect(zoomToFit).toHaveBeenCalledOnce()
  })

  it('says so, with the key', () => {
    const button = renderControls()
    fireEvent.focus(button)
    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent('Press again to return.')
    expect(tooltip.querySelector('kbd')).toHaveTextContent(/1$/)
    expect(button.getAttribute('aria-keyshortcuts')).toMatch(/Shift\+(?:Meta\+)?1$/)
  })

  it('names no key when the person took it away', () => {
    const button = renderControls({ 'workspaceCanvas.zoomToFit': null })
    fireEvent.focus(button)
    expect(screen.getByRole('tooltip').querySelector('kbd')).toBeNull()
    expect(button).not.toHaveAttribute('aria-keyshortcuts')
  })
})
