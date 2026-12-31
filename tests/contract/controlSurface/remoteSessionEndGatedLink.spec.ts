// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { PluginOperationSnapshot } from '../../../src/contexts/plugins/domain/pluginHostTypes'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'
import { createPtyStreamGate } from '../../support/ptyStreamGate'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

type TerminalNode = { node: { id: string; sessionId?: string; terminal?: unknown } }

const REMOTE_SPACE = { projectId: 'project', spaceId: 'space' }

/**
 * Two real Workers with a link on which the exit of a command overtakes the attach of the home
 * Worker: the command ends within one round trip of its spawn answer (#998).
 */
async function createWorkersWithSlowAttach() {
  const engine = new FakeTerminalProcessEngine()
  let count = 0
  engine.spawn.mockImplementation(async () => ({ sessionId: `remote-${++count}` }))
  let gate: Awaited<ReturnType<typeof createPtyStreamGate>> | null = null
  const workers = await createFastExitWorkers({
    remoteEngine: engine,
    portToRemote: async remotePort => {
      gate = await createPtyStreamGate(remotePort)
      return gate.port
    },
  })
  const link = gate!
  const createTerminal = async () =>
    (
      await workers.call<TerminalNode>('node.create', {
        kind: 'terminal',
        ...REMOTE_SPACE,
        data: { command: 'printf done', shell: '/bin/sh' },
      })
    ).node

  // The first remote session opens the connection. It goes on, and shares it with the next one.
  await createTerminal()
  await expect.poll(() => link.receivedCount('attached'), { timeout: 5_000 }).toBeGreaterThan(0)

  return {
    workers,
    createTerminal,
    /** Runs the start of a command, whose program then ends while the attach is under way. */
    endBeforeAttach: async <T>(start: () => Promise<T>): Promise<T> => {
      link.hold()
      const sessions = count
      const sessionId = `remote-${sessions + 1}`
      const exits = link.receivedCount('exit')
      const started = await start()
      // The attach under way says that the home Worker has registered the session.
      await expect
        .poll(() => (count > sessions ? link.heldCount() : 0), { timeout: 5_000 })
        .toBeGreaterThan(0)
      engine.emitData({ sessionId, data: 'done' })
      engine.emitExit({ sessionId, exitCode: 7 })
      await expect.poll(() => link.receivedCount('exit'), { timeout: 5_000 }).toBe(exits + 1)
      link.release()
      return started
    },
    dispose: async () => {
      await workers.dispose()
      await link.dispose()
    },
  }
}

describe('a command on a remote Worker that ends before the home Worker is attached', () => {
  it('is a completed plugin job with its output', async () => {
    const { workers, endBeforeAttach, dispose } = await createWorkersWithSlowAttach()
    try {
      const host = await workers.openPluginView()
      const { operationId } = await endBeforeAttach(() =>
        host<PluginOperationSnapshot>('operations.start', {
          target: REMOTE_SPACE,
          command: process.execPath,
          args: ['--version'],
        }),
      )
      const read = () => host<PluginOperationSnapshot>('operations.get', { operationId })
      await expect
        .poll(async () => (await read()).status, { timeout: 5_000 })
        .toMatch(/^(completed|cancelled|failed)$/)
      expect(await read()).toMatchObject({
        status: 'completed',
        exitCode: 7,
        output: 'done',
        truncated: false,
        error: null,
      })
    } finally {
      await dispose()
    }
  }, 20_000)

  it('is a terminal window with its output and exit code', async () => {
    const { workers, createTerminal, endBeforeAttach, dispose } =
      await createWorkersWithSlowAttach()
    try {
      const { id, sessionId } = await endBeforeAttach(createTerminal)
      await expect
        .poll(
          async () =>
            (await workers.call<TerminalNode>('node.get', { nodeId: id }, 'query')).node.terminal,
          { timeout: 5_000 },
        )
        .toMatchObject({ state: 'exited', exitCode: 7 })
      expect(await workers.call('session.snapshot', { sessionId }, 'query')).toMatchObject({
        scrollback: 'done',
        truncated: false,
      })
    } finally {
      await dispose()
    }
  }, 20_000)
})
