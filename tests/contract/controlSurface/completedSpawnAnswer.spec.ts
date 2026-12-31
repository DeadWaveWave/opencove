// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { spawnTerminalWithActivity } from '../../../src/app/main/controlSurface/handlers/terminalAgentActivitySpawn'
import { toFileUri } from '../../../src/contexts/filesystem/domain'
import { COMPLETED_SPAWN_CLIENT_FEATURES } from '../../../src/shared/contracts/controlSurface/clientFeatures'
import { SessionRegistrationRejectedError } from '../../../src/shared/runtime/sessionRegistrationOwner'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

type Workers = Awaited<ReturnType<typeof createFastExitWorkers>>

const size = { cols: 80, rows: 24 }

// Both answers of the compat branch `completed-terminal-spawn-answer`, at every spawn operation.
describe('the answer to a terminal spawn whose process has already ended', () => {
  let workers: Workers
  beforeAll(async () => {
    workers = await createFastExitWorkers()
  }, 20_000)
  afterAll(async () => {
    await workers.dispose()
  })

  it.each([
    {
      id: 'pty.spawn',
      payload: (at: Workers) => ({ cwd: at.localRoot, command: '/bin/sh', args: [], ...size }),
    },
    {
      id: 'session.spawnTerminal',
      payload: () => ({ spaceId: 'mountless-space', command: '/bin/sh', args: [], ...size }),
    },
    {
      id: 'pty.spawnInMount',
      payload: (at: Workers) => ({
        mountId: at.remoteMountId,
        cwdUri: toFileUri(at.remoteRoot),
        command: '/bin/sh',
        args: [],
        ...size,
      }),
    },
  ])('$id names the session only to a caller that reads ended sessions', async operation => {
    const payload = operation.payload(workers)
    await expect(workers.call(operation.id, payload)).rejects.toThrow('terminal.spawn_failed')
    await expect(
      workers.call(operation.id, payload, 'command', COMPLETED_SPAWN_CLIENT_FEATURES),
    ).resolves.toMatchObject({ sessionId: expect.stringMatching(/./) })
  })

  it('still tells the owner of the launch which session it started', async () => {
    const onSpawned = vi.fn()
    const spawned = await spawnTerminalWithActivity(
      {
        spawnSession: () =>
          Promise.reject(new SessionRegistrationRejectedError('ended', 'completed')),
      },
      {
        activity: undefined,
        failureLog: undefined,
        args: [],
        command: '/bin/sh',
        cwd: '/tmp',
        env: undefined,
        interactiveShell: false,
        ...size,
        acceptCompleted: true,
        onSpawned,
      },
    )
    expect(spawned).toEqual({ sessionId: 'ended' })
    expect(onSpawned.mock.calls).toEqual([['ended']])
  })
})
