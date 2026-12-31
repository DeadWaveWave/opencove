// @vitest-environment node
/**
 * `terminal stop` over a filter sends what it selected with (the kind, --state, --title and the
 * Space it looked in) with every session.stopNode, so the Worker stops only a terminal that still
 * matches. A terminal the Worker refuses is a failed row that says it was not stopped.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const terminal = (id: string, title: string) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind: 'terminal',
  title,
  frame,
  data: {},
  terminal: {
    state: 'running',
    sessionId: `session-${id}`,
    exitCode: null,
    startedAt: null,
    endedAt: null,
    command: null,
  },
})

function world(refuse?: string) {
  const f = identityFixture(true)
  const nodes = [terminal('node-aaaaa01', 'Dev server'), terminal('node-aaaaa02', 'Dev server')]
  const original = f.io.fetch!
  const ended = new Set<string>()
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    const payload = request.payload ?? {}
    const answer = (body: unknown) => {
      f.requests.push(request)
      return new Response(JSON.stringify(body))
    }
    if (request.id === 'node.list') {
      return answer({
        ok: true,
        value: { projectId: project.id, spaceId: space.id, revision: 1, nodes },
      })
    }
    const found = nodes.find(item => item.id === payload.nodeId)
    if (request.id === 'node.get' && found) {
      const done = ended.has(found.id)
      return answer({
        ok: true,
        value: {
          node: done
            ? { ...found, terminal: { ...found.terminal, state: 'exited', stopped: true } }
            : found,
        },
      })
    }
    if (request.id === 'session.stopNode' && found) {
      if (found.id === refuse) {
        return answer({
          ok: false,
          error: {
            code: 'node.unsupported_operation',
            debugMessage: 'Terminal "Dev server" is titled "Renamed" now. Nothing was changed.',
            details: { reason: 'unexpected_title', nodeId: found.id, title: 'Renamed' },
          },
        })
      }
      if (payload.dryRun !== true) {
        ended.add(found.id)
      }
      return answer({ ok: true, value: { requested: true, stopped: true } })
    }
    return original(url, init)
  }
  const sent = () => f.requests.filter(r => r.id === 'session.stopNode').map(r => r.payload)
  return { ...f, sent }
}

describe('terminal stop --all', () => {
  it('sends the kind, state, title and Space it selected with, on every stop', async () => {
    const f = world()
    const argv = ['terminal', 'stop', '--state', 'running', '--title', 'dev server', '--all']
    await run(argv, f.io)
    expect(f.sent()).toHaveLength(2)
    for (const payload of f.sent()) {
      expect(payload).toMatchObject({
        expectedKinds: ['terminal'],
        expectedState: 'running',
        expectedTitles: ['dev server'],
        expectedSpaceIds: [space.id],
      })
    }
  })

  it('sends them with the preview too', async () => {
    const f = world()
    await run(['terminal', 'stop', '--title', 'Dev server', '--all', '--dry-run'], f.io)
    expect(f.sent()).toHaveLength(2)
    for (const payload of f.sent()) {
      expect(payload).toMatchObject({ dryRun: true, expectedTitles: ['Dev server'] })
    }
  })

  // session.stopNode of 0.6.0 and 0.7.0 does not read them.
  it('sends none to a Worker that does not advertise them', async () => {
    const f = world()
    f.values['system.capabilities'] = { features: { controlSurfaceInputsV2: true } }
    expect(await run(['terminal', 'stop', '--title', 'Dev server', '--all'], f.io)).toBe(0)
    expect(f.sent()).toHaveLength(2)
    for (const payload of f.sent()) {
      expect(Object.keys(payload).filter(key => key.startsWith('expected'))).toEqual([])
    }
  })

  it('reports a terminal the Worker refused as a failed row that was not stopped', async () => {
    const f = world('node-aaaaa01')
    const code = await run(['terminal', 'stop', '--title', 'Dev server', '--all'], f.io)
    expect(code).toBe(1)
    const rows = JSON.parse(f.out()).results
    expect(rows[0]).toMatchObject({ target: 'node-aaaaa01', ok: false, changed: false })
    expect(rows[0].error.message).toContain('Nothing was changed')
    expect(rows[1]).toMatchObject({ target: 'node-aaaaa02' })
  })
})
