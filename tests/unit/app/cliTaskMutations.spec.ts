// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node } from './cliIdentity.helpers'

// The fixture's one node is a terminal: by name, --task and note --node would not select it.
const cases = [
  {
    id: 'task.claim',
    args: ['task', 'claim', '--task', node.id, '--agent', node.id],
    payload: { taskNodeId: node.id, agentNodeId: node.id },
    value: { revision: 2, changed: true, node: { ...node, kind: 'task' } },
  },
  {
    id: 'task.release',
    args: ['task', 'release', '--task', node.id, '--status', 'ai_done'],
    payload: { taskNodeId: node.id, status: 'ai_done' },
    value: { revision: 2, changed: true, node: { ...node, kind: 'task' } },
  },
  {
    id: 'note.append',
    args: ['note', 'append', '--node', node.id, '--text', 'result'],
    payload: { nodeId: node.id, text: 'result' },
    value: { revision: 2, nodeId: node.id, appendedBytes: 6, totalBytes: 6 },
  },
]
it.each(cases)('resolves stable IDs and prints newline JSON for $id', async c => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: cases.map(({ id }) => ({ id })) }
  f.values[c.id] = c.value
  expect(await run([...c.args, '--pretty'], f.io)).toBe(0)
  // An append reports changed (it wrote bytes) beside the Worker's result.
  expect(JSON.parse(f.out())).toEqual(
    c.id === 'note.append' ? { changed: true, ...c.value } : c.value,
  )
  expect(f.out()).toMatch(/\n$/)
  expect(f.requests.at(-1)).toMatchObject({ id: c.id, payload: c.payload })
  expect(f.requests.some(r => r.id === 'system.operations')).toBe(true)
})
it.each(cases.flatMap(c => [true, false].map(inside => ({ ...c, inside }))))(
  'returns exit 5 before unsupported $id (grant=$inside)',
  async c => {
    const f = identityFixture(c.inside)
    f.values['system.operations'] = { operations: [] }
    expect(await run([...c.args, '-o', 'json'], f.io)).toBe(5)
    expect(f.out()).toBe('')
    expect(f.error().hint).toBe('Restart or update OpenCove, then retry.')
    expect(f.requests.some(r => r.id === c.id || r.id === 'node.update')).toBe(false)
  },
)
it('preflights raw API mutation and preserves real authorization errors', async () => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: [] }
  expect(
    await run(
      [
        'api',
        'call',
        'task.claim',
        '--input',
        JSON.stringify({ taskNodeId: node.id }),
        '-o',
        'json',
      ],
      f.io,
    ),
  ).toBe(5)
  const denied = identityFixture()
  denied.io.fetch = vi.fn(
    async () =>
      new Response(JSON.stringify({ ok: false, error: { code: 'common.forbidden' } }), {
        status: 403,
      }),
  )
  expect(await run(['task', 'claim', '--task', node.id, '-o', 'json'], denied.io)).toBe(4)
  expect(denied.out()).toBe('')
})
it.each(['file', 'stdin'])('preserves literal text from %s', async source => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: [{ id: 'note.append' }] }
  f.values['note.append'] = { revision: 2, nodeId: node.id, appendedBytes: 4, totalBytes: 4 }
  f.io.readTextFile = vi.fn(async () => ' x\n ')
  f.io.readStdinText = vi.fn(async () => ' x\n ')
  expect(
    await run(
      [
        'note',
        'append',
        '--node',
        node.id,
        '--text-file',
        source === 'stdin' ? '-' : 'result.txt',
        '--fields',
        'nodeId,totalBytes',
      ],
      f.io,
    ),
  ).toBe(0)
  expect(f.requests.at(-1)?.payload.text).toBe(' x\n ')
  expect(JSON.parse(f.out())).toEqual({ nodeId: node.id, totalBytes: 4 })
})
it.each([[], ['--text', ''], ['--text', 'a', '--text-file', '-']].map(args => ({ args })))(
  'rejects invalid text source %j before connecting',
  async ({ args }) => {
    const f = identityFixture()
    expect(await run(['note', 'append', '--node', node.id, ...args, '-o', 'json'], f.io)).toBe(2)
    expect(f.requests).toHaveLength(0)
    expect(f.out()).toBe('')
  },
)
it('projects task envelope fields and names the holder on refusal', async () => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: [{ id: 'task.claim' }] }
  f.values['task.claim'] = { revision: 2, changed: false, node: { ...node, kind: 'task' } }
  expect(
    await run(['task', 'claim', '--task', node.id, '--fields', 'id,revision,changed'], f.io),
  ).toBe(0)
  expect(JSON.parse(f.out())).toEqual({ revision: 2, changed: false, node: { id: node.id } })
  const conflict = identityFixture(),
    fetch = conflict.io.fetch
  conflict.values['system.operations'] = f.values['system.operations']
  conflict.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'task.claim'
      ? new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'task.already_claimed',
              details: { taskNodeId: node.id, holder: { nodeId: 'other', title: 'Reviewer' } },
            },
          }),
        )
      : fetch(url, init)
  expect(await run(['task', 'claim', '--task', node.id, '-o', 'json'], conflict.io)).toBe(1)
  expect(conflict.error()).toMatchObject({
    message: expect.stringContaining('Reviewer'),
    hint: expect.stringContaining('release'),
    details: { holder: { nodeId: 'other' } },
  })
  expect(conflict.out()).toBe('')
})

it('says on stderr that another agent was not told, with no command; a claim for yourself says nothing', async () => {
  for (const other of [true, false]) {
    const f = identityFixture()
    let stderr = ''
    f.io.stderr.write = text => {
      stderr += text
    }
    f.values['system.operations'] = { operations: [{ id: 'task.claim' }] }
    f.values['task.claim'] = {
      revision: 2,
      changed: true,
      node: { ...node, kind: 'task' },
      status: { from: 'todo', to: 'doing' },
      ...(other ? { notified: false, agent: { id: 'node-helper', title: 'Helper' } } : {}),
    }
    // eslint-disable-next-line no-await-in-loop -- For another agent, then for yourself.
    expect(await run(['task', 'claim', '--task', node.id], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({
      status: { from: 'todo', to: 'doing' },
      ...(other ? { notified: false } : {}),
    })
    expect(stderr).toBe(other ? '"Helper" was not told.\n' : '')
  }
})

it('projects the status change and notified beside the task node', async () => {
  const f = identityFixture()
  f.values['system.operations'] = { operations: [{ id: 'task.claim' }] }
  f.values['task.claim'] = {
    revision: 2,
    changed: true,
    node: { ...node, kind: 'task' },
    status: { from: 'todo', to: 'doing' },
    notified: false,
    agent: { id: 'node-helper', title: 'Helper' },
  }
  expect(
    await run(
      ['task', 'claim', '--task', node.id, '--fields', 'id,status.from,status.to,notified'],
      f.io,
    ),
  ).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    status: { from: 'todo', to: 'doing' },
    notified: false,
    node: { id: node.id },
  })
})

it('preserves authorization failure from discovery after successful selector reads', async () => {
  const f = identityFixture(),
    fetch = f.io.fetch
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'system.operations'
      ? new Response(JSON.stringify({ ok: false, error: { code: 'common.forbidden' } }), {
          status: 403,
        })
      : fetch(url, init)
  expect(await run(['task', 'claim', '--task', node.id, '-o', 'json'], f.io)).toBe(4)
  expect(f.out()).toBe('')
  expect(f.requests.some(r => r.id === 'task.claim')).toBe(false)
})
it('rejects unknown projected fields before any mutation', async () => {
  const f = identityFixture()
  expect(
    await run(
      ['note', 'append', '--node', node.id, '--text', 'x', '--fields', 'missing', '-o', 'json'],
      f.io,
    ),
  ).toBe(2)
  expect(f.requests).toHaveLength(0)
})

it.each(['agent_identity_mismatch', 'not_current_holder'])(
  'explains descendant authorization refusals: %s',
  async reason => {
    const f = identityFixture(),
      fetch = f.io.fetch
    f.io.fetch = async (url, init) =>
      JSON.parse(String(init?.body)).id === 'task.claim'
        ? new Response(
            JSON.stringify({ ok: false, error: { code: 'common.forbidden', details: { reason } } }),
            { status: 403 },
          )
        : fetch(url, init)
    expect(await run(['task', 'claim', '--task', node.id, '-o', 'json'], f.io)).toBe(4)
    expect(f.error()).toMatchObject({
      message: 'You can claim or release tasks only for your own agents or agents you started.',
    })
    expect(f.out()).toBe('')
  },
)

function refusing(error: unknown) {
  const f = identityFixture(),
    fetch = f.io.fetch
  f.values['node.list'] = {
    nodes: [
      node,
      { ...node, id: 'task-1', kind: 'task', title: 'Update deps' },
      { ...node, id: 'note-1', kind: 'note', title: 'Notes' },
    ],
  }
  f.io.fetch = async (url, init) =>
    JSON.parse(String(init?.body)).id === 'task.claim'
      ? new Response(JSON.stringify({ ok: false, error }))
      : fetch(url, init)
  return f
}
const space = (id: string, name: string) => ({ id, name })
const differentSpace = (agentSpace: { id: string; name: string } | null) => ({
  code: 'common.invalid_input',
  debugMessage: `Task "Update deps" is in Space "Review"; agent "Lead" is ${agentSpace ? 'in Space "Main"' : 'on the root canvas'}. An agent claims tasks in its own Space. Moving the task changes the person's canvas. Nothing was changed.`,
  details: {
    reason: 'different_space',
    task: { id: 'task-1', title: 'Update deps', space: space('space-review', 'Review') },
    agent: { id: node.id, title: 'Lead', space: agentSpace },
  },
})

it('offers the move that makes a cross-Space claim possible, then the same claim again', async () => {
  const f = refusing(differentSpace(space('space-main', 'Main')))
  expect(await run(['task', 'claim', '--task', 'task-1', '-o', 'json'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'common.invalid_input',
    message:
      'Task "Update deps" is in Space "Review"; agent "Lead" is in Space "Main". An agent claims tasks in its own Space. Moving the task changes the person\'s canvas. Nothing was changed.',
    details: { reason: 'different_space' },
    next: [
      'opencove node move --node task-1 --to space-main',
      'opencove task claim --task task-1 -o json',
    ],
  })
})

it('offers the root canvas as the destination when the agent is not in a Space', async () => {
  const f = refusing(differentSpace(null))
  expect(await run(['task', 'claim', '--task', 'task-1'], f.io)).toBe(2)
  expect(f.error().next).toEqual([
    'opencove node move --node task-1 --root-canvas',
    'opencove task claim --task task-1',
  ])
})

it('answers a holder of another kind with the wrong-kind answer', async () => {
  const f = refusing({
    code: 'node.unsupported_operation',
    debugMessage: '"Notes" is a note, not an agent. Nothing was changed.',
    details: {
      reason: 'not_an_agent',
      node: { id: 'note-1', title: 'Notes', kind: 'note' },
      projectId: node.projectId,
    },
  })
  expect(await run(['task', 'claim', '--task', 'task-1', '--agent', 'note-1'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'node.unsupported_operation',
    message: '"Notes" is a note, not an agent. Nothing was changed.',
    next: [`opencove agent list --project ${node.projectId}`, 'opencove node get --node note-1'],
  })
})
