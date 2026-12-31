// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { wireFeatureGate } from '../../../src/app/cli/core/wireFeatures'
import { readReleasedWorkers } from '../../support/releasedWorkers'
import { identityFixture, node, who } from './cliIdentity.helpers'

/** The oldest Worker the CLI works with: its operations, its input keys and its features. */
const [released] = readReleasedWorkers()
const baseline = released.operations

const agent = { ...node, id: 'node-agent-1', kind: 'agent', title: 'Reviewer' }

function oldWorker(options: { inputsV3?: boolean; without?: string } = {}) {
  const f = identityFixture()
  f.values['system.operations'] = {
    operations: Object.keys(baseline)
      .filter(id => id !== options.without)
      .map(id => ({ id })),
  }
  const features = [...released.features, ...(options.inputsV3 ? ['controlSurfaceInputsV3'] : [])]
  f.values['system.capabilities'] = {
    features: Object.fromEntries(features.map(name => [name, true])),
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

const stop = { sessionId: 'session-1', nodeId: node.id }
const apiStop = (input: object) => [
  'api',
  'call',
  'session.stopNode',
  '--input',
  JSON.stringify({ ...stop, ...input }),
]

// 0.6.0 and 0.7.0 read no such field and would stop the terminal whatever its title is now.
it.each([
  ['expectedTitles', ['Shell']],
  ['expectedKinds', ['terminal']],
  ['expectedState', 'running'],
  ['expectedSpaceIds', [null]],
])('refuses %s of session.stopNode with exit 5 and never sends it', async (field, value) => {
  const f = oldWorker()
  expect(await run(apiStop({ [field]: value }), f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('session.stopNode')
  expect(f.error()).toMatchObject({
    code: 'cli.unsupported',
    message: `This Worker is older than this CLI and does not support the ${field} input of session.stopNode. Nothing was changed.`,
    details: { operation: 'session.stopNode', field, feature: 'controlSurfaceInputsV3' },
  })
  expect(f.error().next).toBeUndefined()
})

it('sends a gated field once the Worker advertises it, and other fields without asking', async () => {
  const f = oldWorker({ inputsV3: true })
  f.values['session.stopNode'] = {}
  expect(await run(apiStop({ expectedTitles: ['Shell'] }), f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'session.stopNode')?.payload.expectedTitles).toEqual([
    'Shell',
  ])
  expect(f.requests.filter(r => r.id === 'system.capabilities')).toHaveLength(1)
  f.requests.length = 0
  expect(await run(apiStop({ dryRun: true }), f.io)).toBe(0)
  expect(f.requests.map(r => r.id)).not.toContain('system.capabilities')
})

/** The sentence of a refusal, for gates and a command of any kind. */
async function refusal(
  field: string,
  gate: string | { feature: string; option: string; words?: string },
  explicit: string[],
  value?: string,
) {
  const gates = {
    fields: value === undefined ? { 'node.update': { [field]: gate } } : {},
    values: value === undefined ? {} : { 'node.update': { [field]: { [value]: gate } } },
  } as never
  const caller = {
    commandPath: 'node update',
    options: { grow: {}, color: {} } as never,
    args: { options: {}, positionals: [], explicitOptions: new Set(explicit) },
  }
  const check = wireFeatureGate(async () => ({ features: {} }), caller, gates)
  return await check('node.update', { [field]: value ?? true }).then(
    () => 'sent',
    error => (error as Error).message,
  )
}

it('names what the caller did: the option, the words of the gate, the kind or the field', async () => {
  const sentence = (what: string) =>
    `This Worker is older than this CLI and does not support ${what}. Nothing was changed.`
  const color = { feature: 'later', option: '--color' }
  expect(await refusal('grow', 'later', ['grow'])).toBe(sentence('--grow on node update'))
  expect(await refusal('labelColor', color, ['color'])).toBe(sentence('--color on node update'))
  expect(await refusal('ids', { ...color, words: 'several --node' }, [])).toBe(
    sentence('several --node on node update'),
  )
  expect(await refusal('grow', 'later', [])).toBe(
    sentence('the grow input of node.update that node update sends'),
  )
  expect(await refusal('kind', 'later', [], 'folder')).toBe(sentence('folder nodes'))
})

it('still creates a plain Space on the older Worker', async () => {
  const f = oldWorker()
  expect(await run(['space', 'create', '--name', 'Review'], f.io)).toBe(0)
  expect(f.received.find(r => r.id === 'space.create')?.payload).toEqual({
    projectId: who.projectId,
    name: 'Review',
  })
})

it('agent restart on a Worker without agent.reload fails with exit 5', async () => {
  const f = oldWorker({ without: 'agent.reload' })
  f.values['node.list'] = { nodes: [agent] }
  expect(await run(['agent', 'restart', '--node', 'node-agent-1'], f.io)).toBe(5)
  expect(f.requests.map(r => r.id)).not.toContain('agent.reload')
  expect(f.error().code).toBe('cli.unsupported')
})

it('agent restart sends timeoutMs only when --timeout is given', async () => {
  const f = oldWorker()
  f.values['node.list'] = { nodes: [agent] }
  // No window claims the request in this fake: agent.restart_unavailable.
  expect(await run(['agent', 'restart', '--node', 'node-agent-1'], f.io)).toBe(1)
  expect(f.error().code).toBe('agent.restart_unavailable')
  expect(f.requests.find(r => r.id === 'agent.reload')!.payload).not.toHaveProperty('timeoutMs')
  f.requests.length = 0
  await run(['agent', 'restart', '--node', 'node-agent-1', '--timeout', '45s'], f.io)
  expect(f.requests.find(r => r.id === 'agent.reload')!.payload.timeoutMs).toBe(45_000)
})

// Every option of a supported Worker works on it: it gets no input key that it does not know.
it.each([
  ['node.create', ['node', 'create', 'note', '--title', 'Brief']],
  ['node.update', ['node', 'update', '--node', 'node-123456', '--title', 'Brief']],
  ['node.delete', ['node', 'delete', '--node', 'node-123456']],
  ['space.update', ['space', 'update', '--space', 'Main', '--name', 'Review']],
  ['worktree.create', ['worktree', 'create', '--space', 'Main', '--name', 'review', '--keep-name']],
  ['space.create', ['space', 'create', '--name', 'Review', '--dry-run']],
  ['node.create', ['node', 'create', 'document', 'README.md']],
  ['node.update', ['node', 'update', '--kind', 'terminal', '--all', '--width', '400', '--dry-run']],
  ['node.delete', ['node', 'delete', '--kind', 'terminal', '--title', 'Shell', '--all']],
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
    {
      nodeId: 'node-term001',
      expectedKinds: ['terminal'],
      expectedState: 'exited',
      expectedSpaceIds: [node.spaceId],
    },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: 1,
    failed: 0,
    dryRun: false,
    results: [{ target: 'node-term001', ok: true, changed: true }],
  })
})
