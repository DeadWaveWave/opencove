import { identityFixture, who } from './cliIdentity.helpers'

export const OLD = '11111111-2222-4333-8444-555555555555'
export const NEW = '66666666-7777-4888-8999-aaaaaaaaaaaa'
export const STARTED = '2026-01-01T10:00:00.000Z'
export const ENDED = '2026-01-01T10:00:04.000Z'
export const OLD_FRAME = { x: 100, y: 200, width: 520, height: 360 }
export const NEAR_FRAME = { x: 640, y: 200, width: 520, height: 360 }

export function terminalNode(id: string, frame: object, record: Record<string, unknown>) {
  const sessionId = id === OLD ? 'session-old' : 'session-new'
  return {
    id,
    kind: 'terminal',
    title: 'Dev server',
    projectId: who.projectId,
    spaceId: who.spaceId,
    frame,
    data: { kind: 'terminal', profileId: 'bash', executionDirectory: '/repo' },
    sessionId,
    ...(id === OLD ? { labelColor: 'blue' } : {}),
    terminal: {
      state: 'running',
      sessionId,
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm run dev',
      ...(id === OLD ? { shell: '/bin/sh' } : {}),
      ...record,
    },
  }
}
export const snapshot = (sessionId: string, text: string) => ({
  sessionId,
  cols: 80,
  rows: 5,
  bufferKind: 'normal',
  serializedScreen: text,
})
export const failure = (status: number, error: Record<string, unknown>) =>
  new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: false, error }), { status })

export type Handler = (payload: Record<string, unknown>) => unknown

/**
 * A Worker holding one terminal (`old`): a stop ends it, a create starts the new one next to
 * it, a delete removes the old one. `handlers` replace single operations.
 */
export function fixture(
  options: {
    old?: Record<string, unknown>
    handlers?: Record<string, Handler>
    newScreen?: string
  } = {},
) {
  const f = identityFixture(true)
  const world = { stopped: false, deleted: false, created: false }
  const oldNode = () =>
    terminalNode(
      OLD,
      OLD_FRAME,
      world.stopped
        ? { state: 'exited', stopped: true, exitCode: null, endedAt: ENDED }
        : (options.old ?? {}),
    )
  const newNode = terminalNode(NEW, NEAR_FRAME, {})
  const defaults: Record<string, Handler> = {
    'node.get': payload => {
      if (payload.nodeId === OLD && !world.deleted) {
        return { node: oldNode() }
      }
      if (payload.nodeId === NEW && world.created) {
        return { node: newNode }
      }
      if (payload.nodeId === who.nodeId) {
        return { node: { ...newNode, id: who.nodeId, kind: 'agent' } }
      }
      return failure(404, { code: 'node.not_found', debugMessage: 'not found' })
    },
    'session.stopNode': () => {
      world.stopped = true
      return { ok: true }
    },
    'session.presentationSnapshot': payload =>
      payload.sessionId === 'session-old'
        ? snapshot('session-old', 'up 101\r\n')
        : snapshot('session-new', options.newScreen ?? 'up 202\r\n'),
    'node.create': () => {
      world.created = true
      return { revision: 8, projectId: who.projectId, spaceId: who.spaceId, node: newNode }
    },
    'node.delete': payload => {
      if (!payload.dryRun) {
        world.deleted = true
      }
      return {
        changed: 1,
        failed: 0,
        dryRun: payload.dryRun === true,
        requiresIncludingSelf: false,
        revision: 9,
        results: [{ target: OLD, ok: true, changed: true }],
        warnings: [],
      }
    },
    'node.update': payload => ({
      changed: true,
      revision: 10,
      node: { ...newNode, frame: payload.frame },
    }),
  }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    if (new URL(String(url)).pathname !== '/invoke') {
      return base(url, init)
    }
    const request = JSON.parse(String(init?.body))
    f.requests.push(request)
    const handler = options.handlers?.[request.id] ?? defaults[request.id]
    const value = handler
      ? handler(request.payload)
      : Object.hasOwn(f.values, request.id)
        ? f.values[request.id]
        : {}
    if (value instanceof Response) {
      return value
    }
    return new Response(JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value }))
  }
  /** The writes and the delete preview, in the order they were sent. */
  const steps = () =>
    f.requests
      .filter(r =>
        ['session.stopNode', 'node.create', 'node.delete', 'node.update', 'terminal.send'].includes(
          r.id,
        ),
      )
      .map(r => (r.id === 'node.delete' && r.payload.dryRun ? 'node.delete(dryRun)' : r.id))
  return Object.assign(f, { world, steps })
}
