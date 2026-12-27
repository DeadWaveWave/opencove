import fs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSessionFinalMessageHandler } from '../../../src/app/main/controlSurface/handlers/sessionFinalMessageHandler'
import type { SessionRecord } from '../../../src/app/main/controlSurface/handlers/sessionRecords'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { resolveExecutionContextDto } from '../../../src/app/main/controlSurface/handlers/sessionLaunchSupport'
import { invokeControlSurface } from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'

const homes = vi.hoisted(() => ({ paths: [] as string[] }))
vi.mock('../../../src/platform/os/HomeDirectory', () => ({
  resolveHomeDirectoryCandidates: () => homes.paths,
  resolveCodexHomeDirectoryCandidates: () => homes.paths.map(home => `${home}/.codex`),
}))
vi.mock('../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient', () => ({
  invokeControlSurface: vi.fn(),
}))
const ctx = {} as ControlSurfaceContext
let root: string
let chats: string
let record: SessionRecord
beforeEach(async () => {
  root = await fs.mkdtemp(join(tmpdir(), 'opencove-transcript-identity-'))
  homes.paths = [root]
  const startedAtMs = Date.now()
  const date = new Date(startedAtMs)
  chats = join(
    root,
    '.codex/sessions',
    String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  )
  await fs.mkdir(chats, { recursive: true })
  record = {
    sessionId: 'current',
    provider: 'codex',
    startedAtMs,
    startedAt: new Date(startedAtMs).toISOString(),
    cwd: root,
    prompt: 'new',
    model: null,
    effectiveModel: null,
    executionContext: resolveExecutionContextDto(root),
    resumeSessionId: null,
    command: 'codex',
    args: [],
    route: { kind: 'local' },
    launchMode: 'new',
  }
})
afterEach(async () => {
  vi.resetAllMocks()
  homes.paths = []
  await fs.rm(root, { recursive: true, force: true })
})
async function transcript(id: string, answer: boolean) {
  const lines = [
    { type: 'session_meta', payload: { id, cwd: root, timestamp: record.startedAt } },
    { type: 'event_msg', payload: { type: 'task_started' } },
    ...(answer
      ? [
          {
            type: 'event_msg',
            payload: { type: 'task_complete', last_agent_message: `${id} answer` },
          },
        ]
      : []),
  ]
  await fs.writeFile(
    join(chats, `rollout-${id}.jsonl`),
    lines.map(line => JSON.stringify(line)).join('\n') + '\n',
  )
}
function local(sessions: Map<string, SessionRecord>) {
  const surface = createControlSurface()
  registerSessionFinalMessageHandler(surface, {
    sessions,
    topology: {} as WorkerTopologyStore,
    resolveNode: async () => ({
      value: { ...record, nodeId: 'node', resumeSessionId: null },
      route: { kind: 'local' },
    }),
  })
  return surface
}
const query = (
  surface: ReturnType<typeof createControlSurface>,
  payload: unknown,
  id = 'session.finalMessage',
) => surface.invoke(ctx, { kind: 'query', id, payload })

it('preserves legacy null results when no conversation has been written', async () => {
  expect(
    await query(local(new Map([[record.sessionId, record]])), { sessionId: ' current ' }),
  ).toMatchObject({
    ok: true,
    value: {
      sessionId: record.sessionId,
      provider: record.provider,
      cwd: record.cwd,
      startedAt: record.startedAt,
      resumeSessionId: null,
      message: null,
    },
  })
})

it('preserves legacy remote dispatch, public session identity and discovery caching', async () => {
  record.route = { kind: 'remote', endpointId: 'remote', remoteSessionId: 'remote-session' }
  const endpoint = { baseUrl: 'http://unused.invalid', token: 'fixture' }
  const surface = createControlSurface()
  registerSessionFinalMessageHandler(surface, {
    sessions: new Map([[record.sessionId, record]]),
    topology: {
      resolveRemoteEndpointConnection: async () => endpoint,
    } as unknown as WorkerTopologyStore,
  })
  vi.mocked(invokeControlSurface).mockResolvedValue({
    result: {
      ok: true,
      value: { sessionId: 'remote-session', resumeSessionId: null, message: null },
    },
  } as never)
  expect(await query(surface, { sessionId: ' current ' })).toMatchObject({
    ok: true,
    value: { sessionId: 'current', resumeSessionId: null, message: null },
  })
  vi.mocked(invokeControlSurface).mockResolvedValue({
    result: {
      ok: true,
      value: { sessionId: 'remote-session', resumeSessionId: 'conversation', message: 'done' },
    },
  } as never)
  expect(await query(surface, { sessionId: 'current' })).toMatchObject({
    ok: true,
    value: { sessionId: 'current', resumeSessionId: 'conversation', message: 'done' },
  })
  expect(record.resumeSessionId).toBe('conversation')
  expect(invokeControlSurface).toHaveBeenLastCalledWith(endpoint, {
    kind: 'query',
    id: 'session.finalMessage',
    payload: { sessionId: 'remote-session' },
  })
})

it('distinguishes remote missing transcripts from existing transcripts with no assistant turn', async () => {
  record.resumeSessionId = 'conversation'
  const remote = local(new Map([[record.sessionId, record]]))
  vi.mocked(invokeControlSurface).mockImplementation(
    async (_endpoint, request) =>
      ({
        result: await remote.invoke(ctx, request),
      }) as never,
  )
  const home = createControlSurface()
  registerSessionFinalMessageHandler(home, {
    sessions: new Map(),
    topology: {
      resolveRemoteEndpointConnection: async () => ({}),
    } as unknown as WorkerTopologyStore,
    resolveNode: async () => ({
      value: { ...record, nodeId: 'node', sessionId: 'home' },
      route: { kind: 'remote', endpointId: 'remote', remoteSessionId: record.sessionId },
    }),
  })
  expect(await query(home, { nodeId: 'node' })).toMatchObject({
    ok: false,
    error: { code: 'session.transcript_not_ready' },
  })
  expect(await query(remote, { sessionId: record.sessionId })).toMatchObject({
    ok: true,
    value: { resumeSessionId: 'conversation', message: null },
  })
  await transcript('conversation', false)
  expect(await query(home, { nodeId: 'node' })).toMatchObject({
    ok: true,
    value: { resumeSessionId: 'conversation', message: null },
  })
}, 10000)
