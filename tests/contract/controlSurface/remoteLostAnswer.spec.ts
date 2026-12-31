// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as http from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { toFileUri } from '../../../src/contexts/filesystem/domain/fileUri'
import type {
  AppErrorDescriptor,
  ListMountsResult,
  ListSessionsResult,
  PrepareOrReviveSessionInput,
  PrepareOrReviveSessionResult,
} from '../../../src/shared/contracts/dto'
import { startAnswerProxy, type AnswerFate } from '../../support/answerProxy'
import { FakeTerminalProcessEngine } from '../../support/FakeTerminalProcessEngine'
import { createMinimalState } from './controlSurfaceHttpServer.sessionStreaming.testUtils'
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

// What the app asks for when it starts: every window gets its session back.
describe('the recovery of a window on another Worker', () => {
  const agentFields = {
    provider: 'codex',
    prompt: '',
    launchMode: 'new',
    resumeSessionId: null,
    resumeSessionIdVerified: false,
    directoryMode: 'workspace',
  }
  const conversation = {
    launchMode: 'resume',
    resumeSessionId: 'conversation-1',
    resumeSessionIdVerified: true,
  }
  const windows = {
    'an agent with a conversation': {
      kind: 'agent',
      status: 'running',
      agent: { ...agentFields, prompt: 'hello', ...conversation },
      sent: 'session.launchAgent',
    },
    'a blank agent': {
      kind: 'agent',
      status: 'standby',
      agent: agentFields,
      sent: 'session.launchAgent',
    },
    'a terminal': { kind: 'terminal', status: null, agent: null, sent: 'pty.spawn' },
  } as const

  async function store(node: object) {
    const state = createMinimalState(workers.localRoot, 'project', 'space')
    Object.assign(state.workspaces[0], { nodes: [node] })
    const { revision } = await workers.call<{ revision: number }>('sync.state', null, 'query')
    await workers.call('sync.writeState', { state, baseRevision: revision })
  }

  async function recover(kind: keyof typeof windows, fate: AnswerFate = 'break') {
    const { sent, agent, ...fields } = windows[kind]
    const directory = {
      executionDirectory: workers.remoteRoot,
      expectedDirectory: workers.remoteRoot,
    }
    const { mounts } = await workers.call<ListMountsResult>(
      'mount.list',
      { projectId: 'project' },
      'query',
    )
    const mount = mounts.find(candidate => candidate.mountId === workers.remoteMountId)!
    const node = {
      id: 'window-1',
      title: 'window',
      position: { x: 0, y: 0 },
      width: 520,
      height: 360,
      workerBinding: { endpointId: mount.endpointId, mountId: mount.mountId },
      ...directory,
      ...fields,
      agent: agent && { ...agent, ...directory },
    }
    await store(node)
    fateOf = operation => (operation === sent ? fate : 'deliver')
    const { nodes } = await workers.call<PrepareOrReviveSessionResult>('session.prepareOrRevive', {
      workspaceId: 'project',
    })
    return { sent, node, prepared: nodes[0]! }
  }

  const prepare = async (input: Partial<PrepareOrReviveSessionInput> = {}) =>
    (
      await workers.call<PrepareOrReviveSessionResult>('session.prepareOrRevive', {
        workspaceId: 'project',
        ...input,
      })
    ).nodes[0]!

  it.each(Object.keys(windows) as Array<keyof typeof windows>)(
    'starts nothing else while it is not known whether it started: %s',
    async kind => {
      const { sent, node, prepared } = await recover(kind)
      expect(line.lost()).toEqual([sent])
      expect(engine.spawn).toHaveBeenCalledTimes(1)
      expect(prepared).toMatchObject({
        sessionId: '',
        recoveryIssue: 'session_unconfirmed',
        lastError: expect.stringContaining('it is not known whether it started'),
        refusal: { code: 'worker.unavailable', details: lost },
        workerBinding: node.workerBinding,
        // The window keeps its conversation, so Retry and the next start resume it.
        ...(node.agent
          ? {
              status: 'standby',
              endedAt: null,
              agent: { resumeSessionId: node.agent.resumeSessionId },
            }
          : {}),
      })

      // Another window that opens the project asks for no second start; a person does.
      fateOf = () => 'deliver'
      expect(await prepare()).toEqual(prepared)
      expect(engine.spawn).toHaveBeenCalledTimes(1)
      expect(await prepare({ nodeIds: ['window-1'], startAgain: true })).toMatchObject({
        sessionId: expect.stringMatching(/./u),
      })
      expect(engine.spawn).toHaveBeenCalledTimes(2)
    },
  )

  it.each(Object.keys(windows) as Array<keyof typeof windows>)(
    'tells a window that opens later about the node as it is then: %s',
    async kind => {
      const { node, prepared } = await recover(kind)
      await workers.call('node.update', { kind: node.kind, nodeId: node.id, title: 'renamed' })
      expect(await prepare()).toEqual({ ...prepared, title: 'renamed' })
      expect(engine.spawn).toHaveBeenCalledTimes(1)
    },
  )

  // The answer of Home can be lost too, or the page is loaded again before it stored the session.
  it.each(Object.keys(windows) as Array<keyof typeof windows>)(
    'gives the session that it started to the next window that asks, while it runs: %s',
    async kind => {
      const { node, prepared } = await recover(kind, 'deliver')
      expect(engine.spawn).toHaveBeenCalledTimes(1)
      const { sessionId } = prepared
      const running = { ...prepared, recoveryState: 'live', isLiveSessionReattach: true }
      // What the client that got no answer stored of it is no news of the session.
      await workers.call('node.update', { kind: node.kind, nodeId: node.id, title: 'renamed' })
      expect(await prepare()).toEqual({ ...running, title: 'renamed' })
      expect(await prepare({ nodeIds: ['window-1'], startAgain: true })).toMatchObject({
        sessionId,
      })
      expect(engine.spawn).toHaveBeenCalledTimes(1)

      engine.emitExit({ sessionId: 'remote-1', exitCode: 0 })
      await vi.waitFor(async () =>
        expect(
          (await workers.call<ListSessionsResult>('session.list', null, 'query')).sessions,
        ).toContainEqual(expect.objectContaining({ sessionId, status: 'exited' })),
      )
      expect((await prepare()).sessionId).not.toBe(sessionId)
      expect(engine.spawn).toHaveBeenCalledTimes(2)
    },
  )

  // The person switched the conversation in the window, and a reload of that one got no answer.
  it.each(['break', 'deliver'] as const)(
    'gives a window that has another conversation by now nothing of its last start: %s',
    async fate => {
      const { node, prepared } = await recover('an agent with a conversation', fate)
      fateOf = () => 'deliver'
      await store({ ...node, agent: { ...node.agent, resumeSessionId: 'conversation-2' } })

      const next = await prepare()
      expect(next.agent?.resumeSessionId).toBe('conversation-2')
      expect(next.sessionId).toMatch(/./u)
      expect(next.sessionId).not.toBe(prepared.sessionId)
    },
  )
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
