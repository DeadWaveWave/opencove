// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

type TerminalNode = { node: { id: string; terminal?: unknown } }

describe('a terminal whose command ends before its spawn is registered', () => {
  // The command ran. "Not started, nothing was created, retry" would run it a second time.
  it.each([
    { worker: 'home', scope: { projectId: 'project' }, shell: null },
    { worker: 'remote', scope: { projectId: 'project', spaceId: 'space' }, shell: '/bin/sh' },
  ])(
    'is created with the result of its run on the $worker Worker',
    async ({ scope, shell }) => {
      const workers = await createFastExitWorkers()
      try {
        const { node } = await workers.call<TerminalNode>('node.create', {
          kind: 'terminal',
          ...scope,
          data: { command: 'printf done', shell },
        })
        await expect
          .poll(
            async () =>
              (await workers.call<TerminalNode>('node.get', { nodeId: node.id }, 'query')).node
                .terminal,
            { timeout: 5_000 },
          )
          .toMatchObject({
            command: 'printf done',
            state: 'exited',
            exitCode: 7,
            endedAt: expect.any(String),
          })
      } finally {
        await workers.dispose()
      }
    },
    20_000,
  )
})
