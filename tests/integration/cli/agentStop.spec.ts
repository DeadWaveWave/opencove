// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { toNodeControlStateStore } from '../../../src/app/main/controlSurface/handlers/nodeControlStateStore'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import { deleteNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeControlDelete'
import { findNodeForNodeControl } from '../../../src/contexts/workspace/application/nodeControl/nodeDtos'
import { nodeDeleteOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/node'
import { createAppError } from '../../../src/shared/errors/appError'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from '../../contract/controlSurface/controlSurfaceHttpServer.sessionStreaming.testUtils'

const nodeId = '00000000-0000-4000-8000-000000000001'
const node = (kind: string, status: string, sessionId: string | null) => ({
  id: nodeId,
  kind,
  sessionId,
  title: 'codex · Reviewer',
  titlePinnedByUser: true,
  titleIsLiteral: true,
  position: { x: 0, y: 0 },
  width: 400,
  height: 300,
  status,
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  task: null,
  agent: null,
  scrollback: null,
  labelColorOverride: null,
})

/** The real CLI against the real node.delete use case; only node.get and the PTY are doubles. */
it.each([
  ['a live agent window', node('agent', 'running', 'pty-1')],
  ['an agent window that already exited', node('agent', 'exited', null)],
  [
    'a remote agent window',
    {
      ...node('agent', 'running', 'remote-pty'),
      workerBinding: { endpointId: 'ssh-box', mountId: 'm' },
    },
  ],
  ['a terminal window', node('terminal', 'running', 'shell')],
])('agent stop on %s joins the CLI to the Worker’s Close', async (_name, target) => {
  const state = createMinimalState('/repo', 'project', 'space')
  state.workspaces[0].nodes = [target]
  const store = createInMemoryPersistenceStore()
  await store.writeAppState(state)
  const killSession = vi.fn()
  const surface = createControlSurface()
  surface.register('node.get', {
    kind: 'query',
    validate: value => value,
    defaultErrorCode: 'node.not_found',
    handle: async () => {
      const current = await toNodeControlStateStore(store).readAppState()
      const found = current && findNodeForNodeControl(current.workspaces, nodeId)
      if (!found) {
        throw createAppError('node.not_found')
      }
      return { node: { ...found.node, projectId: 'project', spaceId: 'space' } }
    },
  })
  registerOperation(surface, nodeDeleteOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input) =>
      deleteNodeForNodeControl({
        store: toNodeControlStateStore(store),
        runtime: { killSession },
        input,
        now: ctx.now(),
      }),
  })
  let output = '',
    error = ''
  const requests: string[] = []
  const io: CliIo = {
    env: { OPENCOVE_CONTROL_URL: 'http://in-memory', OPENCOVE_CONTROL_TOKEN: 'test' },
    stdout: {
      write: value => {
        output += value
      },
    },
    stderr: {
      write: value => {
        error += value
      },
    },
    readTextFile: vi.fn(),
    readStdinText: vi.fn(),
    now: Date.now,
    fetch: async (_url, init) => {
      const request = JSON.parse(String(init?.body))
      requests.push(request.id)
      return new Response(JSON.stringify(await surface.invoke({ now: () => new Date() }, request)))
    },
  }
  const code = await run(['agent', 'stop', '--node', nodeId], io)
  if (target.kind === 'terminal') {
    expect(code, error).toBe(1)
    expect(JSON.parse(error.trim().split('\n').at(-1)!).error.code).toBe(
      'node.unsupported_operation',
    )
    expect(requests).not.toContain('node.delete')
    expect(killSession).not.toHaveBeenCalled()
    expect((await store.readAppState()) as typeof state).toEqual(state)
    return
  }
  expect(code, error).toBe(0)
  expect(JSON.parse(output)).toEqual({
    changed: true,
    nodeId,
    sessionId: target.sessionId,
    closed: true,
    runtimeCleanup: { attempted: target.sessionId !== null, ok: true },
    // What happened to the window's session: the live and remote windows had one to stop; the
    // exited window had none left.
    session: target.sessionId !== null ? 'stopped' : 'none',
    task: null,
  })
  expect(requests).toEqual(expect.arrayContaining(['node.get', 'node.delete']))
  expect(requests).not.toContain('session.stopNode')
  expect(killSession).toHaveBeenCalledTimes(target.sessionId ? 1 : 0)
  const after = (await store.readAppState()) as typeof state
  expect(after.workspaces[0].nodes).toEqual([])
})
