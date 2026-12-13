// @vitest-environment node
/**
 * A write's precondition is left out only for a Worker that says it predates it: it lists no such
 * feature, or it has no capabilities read at all. A capabilities read that got no answer says
 * nothing about the Worker, so the command ends there with that error and the write is never
 * sent without the check the caller asked for.
 */
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, space } from './cliIdentity.helpers'

const plan = {
  ...node,
  id: 'node-plan001',
  title: 'Plan',
  kind: 'note',
  spaceId: space.id,
  data: { kind: 'note' },
  frame: { x: 0, y: 0, width: 200, height: 160 },
}

/** `capabilities`: what the Worker does with the capabilities read. */
function world(capabilities: () => Response | Promise<Response>) {
  const f = identityFixture()
  f.values['node.get'] = { node: plan }
  f.values['node.list'] = { projectId: plan.projectId, spaceId: null, revision: 3, nodes: [plan] }
  f.values['node.delete'] = { nodeId: plan.id, revision: 4 }
  f.values['node.move'] = { changed: true, revision: 4, nodes: [], spaces: [], warnings: [] }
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
const WRITES = ['node.delete', 'node.move', 'node.update']
const COMMANDS = [
  ['node', 'delete', '--node', 'Plan', '--kind', 'note'],
  ['node', 'delete', '--kind', 'note', '--all'],
  ['node', 'move', '--node', 'Plan', '--kind', 'note', '--to', 'Main'],
]

describe('a capabilities read without an answer stops the write', () => {
  const noAnswer: [string, () => Response | Promise<Response>, string][] = [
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
  ]

  for (const [name, capabilities, code] of noAnswer) {
    it.each(COMMANDS.map(argv => [argv.join(' '), argv] as const))(
      `${name}: %s`,
      async (_, argv) => {
        const f = world(capabilities)
        expect(await run([...argv], f.io)).not.toBe(0)
        expect(f.error().code).toBe(code)
        expect(f.requests.map(r => r.id)).toContain('system.capabilities')
        expect(f.requests.filter(r => WRITES.includes(r.id))).toEqual([])
      },
    )
  }
})

describe('a Worker that says it predates the precondition gets the write without it', () => {
  const older: [string, () => Response][] = [
    [
      'it has no capabilities read',
      refused({
        code: 'common.invalid_input',
        debugMessage: 'Unknown control surface query: system.capabilities',
      }),
    ],
    [
      'it lists no such feature',
      () =>
        new Response(JSON.stringify({ ok: true, value: { features: { nodeLineageV1: true } } })),
    ],
  ]

  it.each(older)('%s', async (_name, capabilities) => {
    const f = world(capabilities)
    expect(await run(['node', 'delete', '--node', 'Plan', '--kind', 'note'], f.io)).toBe(0)
    const writes = f.requests.filter(r => r.id === 'node.delete')
    expect(writes).toHaveLength(1)
    expect(writes[0].payload).toEqual({ nodeId: plan.id })
  })
})
