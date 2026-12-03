import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// #427: adding a project approves its folder; windows that could not start in it start now.
const recoverNodesAwaitingApproval = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../../../src/app/renderer/shell/hooks/terminalPreparationRecovery', () => ({
  recoverNodesAwaitingApproval,
}))
const invokeBrowserControlSurface = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock('../../../src/app/renderer/browser/browserControlSurface', () => ({
  invokeBrowserControlSurface,
}))

import { AddProjectDialog } from '../../../src/app/renderer/shell/components/AddProjectDialog'

afterEach(() => {
  vi.clearAllMocks()
})

describe('AddProjectDialog', () => {
  it('tells the terminal recovery once the folder is approved', async () => {
    Object.defineProperty(window, 'opencoveApi', {
      configurable: true,
      value: { filesystem: { stat: vi.fn(async () => ({ kind: 'directory' })) } },
    })
    const onConfirm = vi.fn()
    render(<AddProjectDialog onCancel={vi.fn()} onConfirm={onConfirm} />)

    fireEvent.change(screen.getByTestId('workspace-project-add-path'), {
      target: { value: '/repo/new-project' },
    })
    fireEvent.click(screen.getByTestId('workspace-project-add-confirm'))

    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1))
    expect(invokeBrowserControlSurface).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workspace.approveRoot',
        payload: { path: '/repo/new-project' },
      }),
    )
    expect(recoverNodesAwaitingApproval).toHaveBeenCalledTimes(1)
  })

  it('tells nobody when the approval fails', async () => {
    invokeBrowserControlSurface.mockRejectedValueOnce(new Error('denied'))
    render(<AddProjectDialog onCancel={vi.fn()} onConfirm={vi.fn()} />)

    fireEvent.change(screen.getByTestId('workspace-project-add-path'), {
      target: { value: '/repo/new-project' },
    })
    fireEvent.click(screen.getByTestId('workspace-project-add-confirm'))

    await screen.findByTestId('workspace-project-add-error')
    expect(recoverNodesAwaitingApproval).not.toHaveBeenCalled()
  })
})
