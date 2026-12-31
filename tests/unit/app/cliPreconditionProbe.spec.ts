// @vitest-environment node
/**
 * A stop's precondition is left out only for a Worker that says it predates it: it lists no such
 * feature. A capabilities read that got no answer says nothing about the Worker, so the command
 * ends there with that error and the stop is never sent without the check the caller asked for.
 * Every supported Worker reads the preconditions of the other writes, so it is not asked about them.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, space } from './cliIdentity.helpers'

const server = {
  ...node,
  id: 'node-serv001',
  title: 'Server',
  kind: 'terminal',
  spaceId: space.id,
  frame: { x: 0, y: 0, width: 200, height: 160 },
  terminal: { state: 'running', sessionId: 'session-1', startedAt: null, endedAt: null },
}

/** `capabilities`: what the Worker does with the capabilities read. */
function world(capabilities: () => Response | Promise<Response>) {
  const f = identityFixture()
  f.values['node.get'] = { node: server }
  f.values['node.list'] = { projectId: node.projectId, spaceId: null, revision: 3, nodes: [server] }
  f.values['node.delete'] = { nodeId: server.id, revision: 4 }
  f.values['node.move'] = { changed: true, revision: 4, nodes: [], spaces: [], warnings: [] }
  f.values['session.stopNode'] = { requested: true, stopped: false }
  const fallback = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? 'null'))
    if (request?.id === 'system.capabilities') {
      f.requests.push(request)
      return capabilities()
    }
    return fallback(url, init)
  }
  return f
}

const refused = (error: Record<string, unknown>) => () =>
  new Response(JSON.stringify({ ok: false, error }))
const STOP = ['terminal', 'stop', '--title', 'Server', '--all', '--dry-run']

describe('a capabilities read without an answer ends the stop', () => {
  it.each<[string, () => Response | Promise<Response>, string]>([
    [
      'the connection fails',
      () => Promise.reject(new TypeError('fetch failed')),
      'context.unreachable',
    ],
    [
      'something else answers',
      () => new Response('<html>', { status: 502 }),
      'context.unreachable',
    ],
    ['the Worker cannot say', refused({ code: 'common.unavailable' }), 'common.unavailable'],
  ])('%s', async (_name, capabilities, code) => {
    const f = world(capabilities)
    expect(await run(STOP, f.io)).not.toBe(0)
    expect(f.error().code).toBe(code)
    expect(f.requests.map(r => r.id)).toContain('system.capabilities')
    expect(f.requests.map(r => r.id)).not.toContain('session.stopNode')
  })
})

it('a Worker that lists no such feature gets the stop without the precondition', async () => {
  const f = world(
    () => new Response(JSON.stringify({ ok: true, value: { features: { nodeLineageV1: true } } })),
  )
  await run(STOP, f.io)
  const stops = f.requests.filter(r => r.id === 'session.stopNode')
  expect(stops).toHaveLength(1)
  expect(Object.keys(stops[0].payload).filter(key => key.startsWith('expected'))).toEqual([])
})

it.each([
  [['node', 'delete', '--node', 'Server', '--kind', 'terminal'], 'node.delete'],
  [['node', 'delete', '--kind', 'terminal', '--all'], 'node.delete'],
  [['node', 'move', '--node', 'Server', '--kind', 'terminal', '--to', 'Main'], 'node.move'],
])('%j sends its precondition without asking', async (argv, write) => {
  const f = world(() => Promise.reject(new TypeError('fetch failed')))
  expect(await run(argv, f.io)).toBe(0)
  expect(f.requests.find(r => r.id === write)?.payload.expectedKinds).toEqual(['terminal'])
  expect(f.requests.map(r => r.id)).not.toContain('system.capabilities')
})
