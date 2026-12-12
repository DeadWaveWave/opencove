import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import { registerProjectHandlers } from '../../../src/app/main/controlSurface/handlers/projectHandlers'
import { registerSpaceHandlers } from '../../../src/app/main/controlSurface/handlers/spaceHandlers'
import { createWorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { RequestAuth } from '../../../src/app/main/controlSurface/http/requestAuth'
import type { CreateNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

it('reads and changes tasks and notes through their own nouns against the Worker handlers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencove-kind-verbs-'))
  try {
    const store = createInMemoryPersistenceStore()
    await store.writeAppState(createMinimalState(root, 'project', 'space'))
    const topology = createWorkerTopologyStore({ userDataPath: root })
    const surface = createControlSurface()
    registerNodeControlHandlers(surface, { topology, getPersistenceStore: async () => store })
    registerProjectHandlers(surface, async () => store)
    registerSpaceHandlers(surface, async () => store)
    const ctx = { now: () => new Date(), requestAuth: undefined as RequestAuth | undefined }
    const create = async (payload: Record<string, unknown>) => {
      const result = await surface.invoke(ctx, { kind: 'command', id: 'node.create', payload })
      if (!result.ok) {
        throw new Error(JSON.stringify(result))
      }
      return (result.value as CreateNodeResult).node.id
    }
    const space = { kind: 'spaceId', spaceId: 'space' }
    const caller = await create({ kind: 'note', space, title: 'Caller', data: { text: '' } })
    const note = await create({ kind: 'note', space, title: 'Progress', data: { text: 'Draft' } })
    const task = await create({
      kind: 'task',
      space,
      title: 'Review',
      data: { requirement: 'Check the release notes', priority: 'medium', tags: [] },
    })
    ctx.requestAuth = {
      kind: 'session-grant',
      grant: new SessionGrantRegistry(() => true).issue({
        projectId: 'project',
        spaceId: 'space',
        nodeId: caller,
        sessionId: 'fixture-session',
      }).grant,
    }
    let stdout = '',
      stderr = ''
    const io: CliIo = {
      stdout: { write: s => void (stdout += s) },
      stderr: { write: s => void (stderr += s) },
      env: {
        OPENCOVE_ENV: '1',
        OPENCOVE_PROJECT_ID: 'project',
        OPENCOVE_SPACE_ID: 'space',
        OPENCOVE_NODE_ID: caller,
        OPENCOVE_CONTROL_URL: 'http://in-memory',
        OPENCOVE_CONTROL_TOKEN: 'fixture',
      },
      fetch: async (_url, init) =>
        new Response(JSON.stringify(await surface.invoke(ctx, JSON.parse(String(init?.body))))),
      now: Date.now,
      readTextFile: async () => '',
      readStdinText: async () => '',
    }
    const cli = async (...args: string[]) => {
      stdout = ''
      stderr = ''
      const code = await run(args, io)
      return {
        code,
        json: () => JSON.parse(stdout),
        error: () => JSON.parse(stderr.trim().split('\n').at(-1)!).error,
      }
    }

    const read = await cli('note', 'get', 'Progress')
    expect(read.code).toBe(0)
    expect(read.json()).toEqual((await cli('node', 'get', '--node', note)).json())
    expect(read.json().node.data.text).toBe('Draft')

    const priority = await cli('task', 'update', 'Review', '--priority', 'high', '--tag', 'ui')
    expect(priority.code).toBe(0)
    expect(priority.json().node.data).toMatchObject({ priority: 'high', tags: ['ui'] })

    const done = await cli('task', 'done', 'Review')
    expect(done.code).toBe(0)
    expect(done.json().node.data.status).toBe('done')
    expect((await cli('task', 'get', task)).json().node.data).toMatchObject({
      status: 'done',
      priority: 'high',
      requirement: 'Check the release notes',
    })

    const text = await cli('note', 'update', 'Progress', '--text', 'Build green')
    expect(text.code).toBe(0)
    expect((await cli('note', 'get', note)).json().node.data.text).toBe('Build green')

    const wrong = await cli('task', 'done', 'Progress')
    expect(wrong.code).toBe(1)
    expect(wrong.error()).toMatchObject({
      code: 'node.unsupported_operation',
      message: '"Progress" is a note, not a task. Nothing was changed.',
      next: ['opencove task list --project project', `opencove node get --node ${note}`],
    })
    expect((await cli('note', 'get', note)).json().node.data.text).toBe('Build green')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
