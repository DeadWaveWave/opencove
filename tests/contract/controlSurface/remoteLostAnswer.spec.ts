// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as http from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import type { AppErrorDescriptor } from '../../../src/shared/contracts/dto'
import { startAnswerProxy, type AnswerFate } from '../../support/answerProxy'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'
import { createFastExitWorkers } from './fastExitWorkers.testUtils'

// A change that Home sends to another Worker, and whose answer is lost: only a refused connection
// proves that it was not made.

type Line = Awaited<ReturnType<typeof startAnswerProxy>>

let workers: Awaited<ReturnType<typeof createFastExitWorkers>>
let line: Line
let engine: FakeTerminalProcessEngine
let fateOf: (operation: string) => AnswerFate

beforeEach(async () => {
  engine = new FakeTerminalProcessEngine()
  let sessions = 0
  engine.spawn.mockImplementation(async () => ({ sessionId: `remote-${++sessions}` }))
  fateOf = () => 'deliver'
  workers = await createFastExitWorkers({
    remoteEngine: engine,
    portToRemote: async port => {
      line = await startAnswerProxy(`http://127.0.0.1:${port}`, operation => fateOf(operation))
      return line.port
    },
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await line.close()
  await workers.dispose()
})

/** Home waits this long for the other Worker instead of the real 15 s. */
function limitRemoteRequests(timeoutMs: number) {
  const send = http.invokeControlSurface
  vi.spyOn(http, 'invokeControlSurface').mockImplementation((endpoint, request, options) =>
    send(endpoint, request, { ...options, timeoutMs }),
  )
}

const errorOf = async (id: string, payload: unknown): Promise<AppErrorDescriptor> =>
  await workers.call(id, payload).then(
    value => {
      throw new Error(`${id} answered ${JSON.stringify(value)}`)
    },
    (error: Error) => JSON.parse(error.message) as AppErrorDescriptor,
  )

const lost = { outcome: 'unknown', lostAnswer: 'home_to_worker' }

const changes = {
  'pty.spawnInMount': {
    sent: 'pty.spawn',
    timeoutCode: 'worker.unavailable',
    payload: () => ({ mountId: workers.remoteMountId, command: '/bin/true' }),
  },
  'node.create': {
    sent: 'pty.spawn',
    timeoutCode: 'worker.unavailable',
    payload: () => ({
      kind: 'terminal',
      projectId: 'project',
      space: { kind: 'spaceId', spaceId: 'space' },
      data: { command: 'true', shell: '/bin/sh' },
    }),
  },
  'session.launchAgentInMount': {
    sent: 'session.launchAgent',
    timeoutCode: 'worker.unavailable',
    payload: () => ({
      mountId: workers.remoteMountId,
      provider: 'claude-code',
      prompt: '',
      agentFullAccess: false,
    }),
  },
  'filesystem.createDirectoryInMount': {
    sent: 'filesystem.createDirectory',
    timeoutCode: 'worker.request_timeout',
    payload: () => ({
      mountId: workers.remoteMountId,
      uri: toFileUri(join(workers.remoteRoot, 'folder')),
    }),
  },
  'gitWorktree.removeInMount': {
    sent: 'gitWorktree.remove',
    timeoutCode: 'worker.request_timeout',
    payload: () => ({
      mountId: workers.remoteMountId,
      worktreeUri: toFileUri(join(workers.remoteRoot, 'worktree')),
      force: false,
      deleteBranch: false,
    }),
  },
}

describe.each(Object.entries(changes))('%s on another Worker', (id, change) => {
  it.each(['break', 'garble'] as const)(
    'says that its outcome is not known when the answer is lost: %s',
    async fate => {
      fateOf = operation => (operation === change.sent ? fate : 'deliver')
      const error = await errorOf(id, change.payload())
      expect(line.lost()).toEqual([change.sent])
      expect(error).toMatchObject({ code: 'worker.unavailable', details: lost })
      expect(error.details).toEqual(lost)
    },
  )

  it('says that its outcome is not known when time runs out', async () => {
    limitRemoteRequests(1_000)
    fateOf = operation => (operation === change.sent ? 'silence' : 'deliver')
    const error = await errorOf(id, change.payload())
    expect(line.lost()).toEqual([change.sent])
    expect(error).toMatchObject({ code: change.timeoutCode })
    expect(error.details).toEqual(lost)
  })

  it('was not made when the connection is refused', async () => {
    await line.close()
    const error = await errorOf(id, change.payload())
    expect(error.code).toBe('worker.unavailable')
    expect(error.details ?? {}).not.toHaveProperty('outcome')
  })
})

describe('a launch whose first request got no answer', () => {
  it('was never sent: its outcome is known', async () => {
    fateOf = operation => (operation === 'workspace.approveRoot' ? 'break' : 'deliver')
    const change = changes['session.launchAgentInMount']
    const error = await errorOf('session.launchAgentInMount', change.payload())
    expect(line.requests('session.launchAgent')).toBe(0)
    expect(error.code).toBe('worker.unavailable')
    expect(error.details ?? {}).not.toHaveProperty('outcome')
  })
})

describe('a stop on another Worker', () => {
  const createTerminal = async () =>
    (
      await workers.call<{ node: { id: string; sessionId: string } }>(
        'node.create',
        changes['node.create'].payload(),
      )
    ).node

  it.each([
    ['break', lost],
    ['refused', {}],
  ] as const)('says what is known of it: %s', async (fate, mark) => {
    const node = await createTerminal()
    fateOf = () => 'break'
    if (fate === 'refused') {
      await line.close()
    }
    const input = { sessionId: node.sessionId }
    const killed = await errorOf('session.kill', input)
    expect(killed.code).toBe('terminal.kill_failed')
    expect(killed.details).toEqual({ session: 'stop_failed', ...mark })
    await expect(
      workers.call('session.stopNode', { nodeId: node.id, ...input }),
    ).resolves.toMatchObject({ stopped: false, session: 'stop_failed', ...mark })
  })
})

describe('a replacement whose start got no answer from the other Worker', () => {
  it('starts nothing when the same attempt is asked again; another attempt starts', async () => {
    const old = await workers.call<{ node: { id: string } }>(
      'node.create',
      changes['node.create'].payload(),
    )
    const replacement = (attemptId: string) => ({
      kind: 'terminal',
      near: { nodeId: old.node.id, target: 'reference-container' },
      replaces: old.node.id,
      attemptId,
      data: { command: 'true', shell: '/bin/sh' },
    })
    fateOf = operation => (operation === 'pty.spawn' ? 'break' : 'deliver')
    const attemptId = randomUUID()
    const first = await errorOf('node.create', replacement(attemptId))
    expect(engine.spawn).toHaveBeenCalledTimes(2)

    fateOf = () => 'deliver'
    expect(await errorOf('node.create', replacement(attemptId))).toEqual(first)
    expect(engine.spawn).toHaveBeenCalledTimes(2)

    await workers.call('node.create', replacement(randomUUID()))
    expect(engine.spawn).toHaveBeenCalledTimes(3)
  })
})
