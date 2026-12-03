import { describe, expect, it } from 'vitest'
import {
  approveNodeFolder,
  commandsOf,
  installCanvasHarnessHooks,
  mount,
  retryNodePreparation,
} from '../../support/canvasNodeCommandsHarness'

// #427: the terminal commands that retry a window's preparation and approve its folder go through
// the canvas properties the shell supplies, and take only the node id (and the folder named).

installCanvasHarnessHooks()

describe('terminal preparation commands', () => {
  it('retryPreparation hands the node id to the shell', async () => {
    await mount()

    await commandsOf().terminal.retryPreparation('terminal-1')

    expect(retryNodePreparation).toHaveBeenCalledWith('terminal-1')
  })

  it('approveFolder hands the node id and the named folder to the shell', async () => {
    await mount()

    await commandsOf().terminal.approveFolder('terminal-1', '/repo/new-root')

    expect(approveNodeFolder).toHaveBeenCalledWith('terminal-1', '/repo/new-root')
  })

  it('lets the shell refuse: the rejection reaches the caller', async () => {
    await mount()
    approveNodeFolder.mockRejectedValueOnce(new Error('denied'))

    await expect(commandsOf().terminal.approveFolder('terminal-1', '/repo')).rejects.toThrow(
      'denied',
    )
  })
})
