import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../../src/app/renderer/i18n'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import type { CanvasCommands } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands'
import { CanvasCommandsContext } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/canvasCommands.context'
import { WorkspaceEmptyCanvas } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceEmptyCanvas'

const atViewportCenter = vi.fn(async () => undefined)
const commands = { create: { atViewportCenter } } as unknown as CanvasCommands

function EmptyCanvas(): React.JSX.Element {
  return (
    <I18nProvider>
      <CanvasCommandsContext.Provider value={commands}>
        <div className="workspace-canvas" tabIndex={-1} data-testid="canvas">
          <WorkspaceEmptyCanvas agentSettings={DEFAULT_AGENT_SETTINGS} />
        </div>
      </CanvasCommandsContext.Provider>
    </I18nProvider>
  )
}

describe('WorkspaceEmptyCanvas', () => {
  it.each([
    ['New agent · Codex', 'agent'],
    ['New terminal', 'terminal'],
    ['New note', 'note'],
    ['New task', 'task'],
  ])('%s creates one in the middle of what is on screen', (name, kind) => {
    atViewportCenter.mockClear()
    render(<EmptyCanvas />)
    const row = screen.getByRole('button', { name: new RegExp(name) })
    fireEvent.click(row, { detail: 1 })
    fireEvent.click(row, { detail: 2 })
    expect(atViewportCenter).toHaveBeenCalledExactlyOnceWith(kind)
  })

  it('has the keyboard as soon as it appears, so its shortcuts work without a click', () => {
    render(<EmptyCanvas />)
    expect(document.activeElement).toBe(screen.getByTestId('canvas'))
  })

  it('lets the first press give the focus anew, as the mouse gives it', () => {
    render(<EmptyCanvas />)
    const canvas = screen.getByTestId('canvas')
    fireEvent.pointerDown(canvas)
    expect(document.activeElement).toBe(document.body)
    canvas.focus()
    fireEvent.pointerDown(canvas)
    expect(document.activeElement).toBe(canvas)
  })

  it('takes the keyboard over from a screen that is leaving', () => {
    const screenThatLeaves = (isLeaving: boolean) => (
      <div key="leaving" inert={isLeaving}>
        <button data-testid="own">Add project</button>
      </div>
    )
    const { rerender } = render(<>{screenThatLeaves(false)}</>)
    screen.getByTestId('own').focus()
    rerender(
      <>
        {screenThatLeaves(true)}
        <EmptyCanvas />
      </>,
    )
    expect(document.activeElement).toBe(screen.getByTestId('canvas'))
  })

  it.each([
    ['a field', <input key="own" data-testid="own" />],
    [
      'a dialog',
      <div key="own" role="dialog">
        <button data-testid="own">Create</button>
      </div>,
    ],
    [
      'a menu',
      <div key="own" role="menu">
        <button data-testid="own">Open</button>
      </div>,
    ],
  ])('leaves the keyboard with %s that has it', (_name, owner) => {
    const { rerender } = render(<>{owner}</>)
    screen.getByTestId('own').focus()
    rerender(
      <>
        {owner}
        <EmptyCanvas />
      </>,
    )
    expect(document.activeElement).toBe(screen.getByTestId('own'))
  })
})
