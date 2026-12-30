// @vitest-environment node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { WireInputManifest } from '../../support/wireInputManifest'
import { identityFixture, node, who } from './cliIdentity.helpers'

/** The released Worker: its operations, its input keys, and what it does with an unknown key. */
const baseline = (
  JSON.parse(readFileSync(join(__dirname, 'fixtures/wireInputKeys.baseline.json'), 'utf8')) as {
    operations: WireInputManifest
  }
).operations

const agent = { ...node, id: 'node-agent-1', kind: 'agent', title: 'Reviewer' }

function oldWorker(options: { inputsV2?: boolean } = {}) {
  const f = identityFixture()
  f.values['system.operations'] = { operations: Object.keys(baseline).map(id => ({ id })) }
  f.values['system.capabilities'] = {
    features: {
      nodeLineageV1: true,
      boundedAgentSpawningV1: true,
      eventStreamV1: true,
      nodeNearPlacementV1: true,
      ...(options.inputsV2 ? { controlSurfaceInputsV2: true } : {}),
    },
  }
  const received: { id: string; payload: Record<string, unknown> }[] = []
  const unrecognized: string[] = []
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : null
    const shape = request ? baseline[request.id] : undefined
    if (request && shape?.contract === 'schema' && shape.unknownKeys) {
      const payload = (request.payload ?? {}) as Record<string, unknown>
      const unknown = Object.keys(payload).filter(key => !shape.keys.includes(key))
      if (unknown.length) {
        unrecognized.push(`${request.id}.${unknown.join(',')}`)
      }
      if (unknown.length && shape.unknownKeys === 'strict') {
        f.requests.push(request)
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'common.invalid_input', debugMessage: `Unrecognized: ${unknown}` },
          }),
        )
      }
      if (shape.unknownKeys === 'strip') {
        for (const key of unknown) {
          delete payload[key]
        }
      }
      received.push({ id: request.id, payload })
    }
    if (request?.id === 'node.get' && request.payload?.nodeId === agent.id) {
      f.requests.push(request)
      return new Response(JSON.stringify({ ok: true, value: { node: agent } }))
    }
    if (request?.id === 'agent.reload') {
      f.requests.push(request)
      return new Response(
        JSON.stringify({
          ok: true,
          value: {
            nodeId: agent.id,
            projectId: agent.projectId,
            previousSessionId: 'session-old',
            requestId: 'request-1',
            accepted: false,
          },
        }),
      )
    }
    return original(url, init)
  }
  return { ...f, received, unrecognized }
}

it('refuses space create --dry-run with exit 5 and never sends space.create', async () => {
  const f = oldWorker()
  expect(await run(['space', 'create', '--name', 'Review', '--dry-run'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('space.create')
  expect(f.error()).toMatchObject({
    code: 'cli.unsupported',
    message:
      'This Worker is older than this CLI and does not support --dry-run on space create. Nothing was changed.',
  })
  expect(f.error().next).toBeUndefined()
})

it('refuses space create --move with exit 5 instead of creating an empty Space', async () => {
  const f = oldWorker()
  f.values['node.list'] = { nodes: [node, { ...node, id: 'node-777777', title: 'Brief' }] }
  expect(await run(['space', 'create', '--name', 'Group', '--move', 'node-777777'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('space.create')
  expect(f.error().message).toContain('--move on space create')
})

it('still creates a plain Space on the older Worker', async () => {
  const f = oldWorker()
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(0)
  expect(f.received.find(r => r.id === 'space.create')?.payload).toEqual({
    projectId: who.projectId,
    name: 'Review',
  })
})

it('sends a gated field once the Worker advertises it', async () => {
  const f = oldWorker({ inputsV2: true })
  await run(['space', 'create', '--name', 'Review', '--dry-run'], f.io)
  expect(f.requests.find(r => r.id === 'space.create')?.payload.dryRun).toBe(true)
  expect(f.requests.filter(r => r.id === 'system.capabilities')).toHaveLength(1)
})

// The released Worker knows node.create but not these kinds: it would answer "Invalid node kind."
it.each(['document', 'folder'])(
  'refuses node create %s with exit 5 and never sends node.create',
  async kind => {
    const f = oldWorker()
    expect(await run(['node', 'create', kind, 'README.md'], f.io)).toBe(5)
    expect(f.requests.map(r => r.id)).not.toContain('node.create')
    expect(f.error()).toMatchObject({
      code: 'cli.unsupported',
      message: `This Worker is older than this CLI and does not support ${kind} nodes. Nothing was changed.`,
      details: { operation: 'node.create', field: 'kind', value: kind },
    })
  },
)

// node.update carries the node's kind: a document or folder window cannot be updated there either.
it('refuses node update of a document window with exit 5 and never sends node.update', async () => {
  const f = oldWorker()
  f.values['node.get'] = { node: { ...node, kind: 'document', title: 'README.md' } }
  expect(await run(['node', 'update', '--node', node.id, '--x', '40'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('node.update')
  expect(f.error()).toMatchObject({
    code: 'cli.unsupported',
    message:
      'This Worker is older than this CLI and does not support document nodes. Nothing was changed.',
  })
})

it('stops a bulk node update at the first folder window with exit 5, sending nothing', async () => {
  const f = oldWorker()
  const folder = { ...node, kind: 'folder', title: 'src' }
  f.values['node.get'] = { node: folder }
  f.values['node.list'] = { nodes: [folder, { ...folder, id: 'node-777777', title: 'docs' }] }
  const argv = ['node', 'update', '--node', node.id, '--node', 'node-777777', '--width', '400']
  const code = await run(argv, f.io)
  expect(code).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('node.update')
  expect(f.error()).toMatchObject({ code: 'cli.unsupported', details: { value: 'folder' } })
})

it('sends node create document once the Worker advertises the generation', async () => {
  const f = oldWorker({ inputsV2: true })
  await run(['node', 'create', 'document', 'README.md'], f.io)
  expect(f.requests.find(r => r.id === 'node.create')?.payload.kind).toBe('document')
})

it('agent restart on the released Worker, which lacks agent.reload, fails with exit 5', async () => {
  const f = oldWorker()
  f.values['node.list'] = { nodes: [agent] }
  expect(await run(['agent', 'restart', '--node', 'node-agent-1'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('agent.reload')
  expect(f.error().code).toBe('cli.unsupported')
})

it('agent restart sends timeoutMs only when --timeout is given', async () => {
  const f = oldWorker()
  f.values['node.list'] = { nodes: [agent] }
  f.values['system.operations'] = {
    operations: [...Object.keys(baseline), 'agent.reload'].map(id => ({ id })),
  }
  // No window claims the request in this fake: agent.restart_unavailable.
  expect(await run(['agent', 'restart', '--node', 'node-agent-1'], f.io)).toBe(1)
  expect(f.error().code).toBe('agent.restart_unavailable')
  expect(f.requests.find(r => r.id === 'agent.reload')!.payload).not.toHaveProperty('timeoutMs')
  f.requests.length = 0
  await run(['agent', 'restart', '--node', 'node-agent-1', '--timeout', '45s'], f.io)
  expect(f.requests.find(r => r.id === 'agent.reload')!.payload.timeoutMs).toBe(45_000)
})

it('api call names the field when no option produced it', async () => {
  const f = oldWorker()
  expect(
    await run(
      ['api', 'call', 'space.create', '--input', '{"projectId":"p","name":"X","dryRun":true}'],
      f.io,
    ),
  ).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('space.create')
  expect(f.error().message).toContain('the dryRun input of space.create')
})

// A plain command that worked on the released Worker still works: nothing it did not ask for is sent.
it.each([
  ['node.create', ['node', 'create', 'note', '--title', 'Brief']],
  ['node.update', ['node', 'update', '--node', 'node-123456', '--title', 'Brief']],
  ['node.delete', ['node', 'delete', '--node', 'node-123456']],
  ['space.update', ['space', 'update', '--space', 'Main', '--name', 'Review']],
  ['worktree.create', ['worktree', 'create', '--space', 'Main', '--name', 'review']],
])('sends %s with released input keys only', async (id, argv) => {
  const f = oldWorker()
  await run(argv, f.io)
  expect(f.received.map(r => r.id)).toContain(id)
  expect(f.unrecognized).toEqual([])
})

const exited = (id: string) => ({
  ...node,
  id,
  title: `Terminal ${id}`,
  frame: { x: 0, y: 0, width: 200, height: 160 },
  terminal: { state: 'exited', sessionId: null, exitCode: 0, startedAt: null, endedAt: null },
})

it('node delete with a filter that matches one node sends the one-node form a released Worker takes', async () => {
  const f = oldWorker()
  f.values['node.list'] = {
    projectId: who.projectId,
    spaceId: who.spaceId,
    revision: 4,
    nodes: [exited('node-term001')],
  }
  f.values['node.delete'] = {
    projectId: who.projectId,
    spaceId: who.spaceId,
    nodeId: 'node-term001',
    runtimeCleanup: { attempted: true, ok: true },
  }
  expect(
    await run(['node', 'delete', '--kind', 'terminal', '--state', 'exited', '--all'], f.io),
  ).toBe(0)
  expect(f.received.filter(r => r.id === 'node.delete').map(r => r.payload)).toEqual([
    { nodeId: 'node-term001' },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 1,
    failed: 0,
    dryRun: false,
    results: [{ target: 'node-term001', ok: true, changed: true }],
  })
})

it('node delete of a real set on a released Worker names the repeated or filter form', async () => {
  const f = oldWorker()
  f.values['node.list'] = {
    projectId: who.projectId,
    spaceId: who.spaceId,
    revision: 4,
    nodes: [exited('node-term001'), exited('node-term002')],
  }
  expect(
    await run(['node', 'delete', '--kind', 'terminal', '--state', 'exited', '--all'], f.io),
  ).toBe(5)
  expect(f.error().message).toContain('does not support several --node or a filter on node delete')
  expect(f.received.some(r => r.id === 'node.delete')).toBe(false)
})

it('refuses worktree create --keep-name with exit 5 instead of renaming the Space', async () => {
  const f = oldWorker()
  expect(await run(['worktree', 'create', '--space', 'Main', '--keep-name'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('worktree.create')
  expect(f.error().message).toContain('--keep-name on worktree create')
})
