// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PluginOperationSnapshot } from '../../../src/contexts/plugins/domain/pluginHostTypes'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

describe('a plugin command that ends before its spawn is registered', () => {
  it.each([
    { worker: 'home', target: { projectId: 'project' } },
    { worker: 'remote', target: { projectId: 'project', spaceId: 'space' } },
  ])(
    'is a completed job with its output and exit code on the $worker Worker',
    async ({ worker, target }) => {
      const workers = await createFastExitWorkers()
      try {
        const host = await workers.openPluginView()
        const started = await host<PluginOperationSnapshot>('operations.start', {
          target,
          command: process.execPath,
          args: ['--version'],
        })
        const read = () =>
          host<PluginOperationSnapshot>('operations.get', {
            operationId: started.operationId,
          })
        await expect
          .poll(async () => (await read()).status, { timeout: 5_000 })
          .toMatch(/^(completed|cancelled|failed)$/)
        expect(await read()).toMatchObject({
          status: 'completed',
          exitCode: 7,
          output: expect.stringContaining(`${worker} output`),
          error: null,
        })
      } finally {
        await workers.dispose()
      }
    },
    20_000,
  )
})
