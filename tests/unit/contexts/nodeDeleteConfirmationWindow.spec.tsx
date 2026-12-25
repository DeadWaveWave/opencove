import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { NodeCloseLoss } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/nodeCloseLoss'
import { NodeDeleteConfirmationWindow } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/NodeDeleteConfirmationWindow'

function renderDialog(loss: NodeCloseLoss | null, nodeIds = ['a']): HTMLElement {
  render(
    <NodeDeleteConfirmationWindow
      nodeDeleteConfirmation={{ nodeIds, primaryNodeTitle: 'Plan', loss, emptyingSpaces: [] }}
      close={vi.fn()}
      confirmNodeDelete={vi.fn(async () => undefined)}
    />,
  )
  return screen.getByRole('alertdialog')
}

describe('the question before a window goes', () => {
  it.each([
    ['agentTurn', 'Closing “Plan” now stops the agent in the middle of its turn.', 'Close'],
    ['note', 'The text of “Plan” will be gone for good.', 'Delete'],
    ['task', 'The task “Plan” will be gone for good.', 'Delete'],
    ['role', 'The role “Plan” and its input will be gone for good.', 'Delete'],
    [null, '“Plan” leaves the canvas.', 'Close'],
  ] as const)('says what is lost and what the button does: %s', (loss, sentence, action) => {
    expect(renderDialog(loss)).toHaveAccessibleDescription(sentence)
    expect(screen.getByTestId('workspace-node-delete-confirm')).toHaveTextContent(action)
  })

  it('counts several windows', () => {
    expect(renderDialog('note', ['a', 'b'])).toHaveTextContent('2 selected windows')
    expect(screen.getByTestId('workspace-node-delete-confirm')).toHaveTextContent('Delete')
  })

  it('takes Enter for yes, but not the space of someone who types on', () => {
    renderDialog('note')
    const confirm = screen.getByTestId('workspace-node-delete-confirm')
    expect(confirm).toHaveFocus()
    // The browser presses a button on Enter and Space unless the key was prevented.
    expect(fireEvent.keyDown(confirm, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(confirm, { key: ' ' })).toBe(false)
  })
})
