// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 100 }
const listed = [
  {
    id: 'note-a',
    projectId: who.projectId,
    spaceId: who.spaceId,
    kind: 'note',
    title: 'Progress',
    frame,
    data: { kind: 'note', preview: 'Build green', chars: 25 },
  },
  {
    id: 'note-b',
    projectId: who.projectId,
    spaceId: who.spaceId,
    kind: 'note',
    title: 'Review',
    frame,
    data: { kind: 'note', preview: 'Open questions', chars: 14 },
  },
  {
    id: 'task-a',
    projectId: who.projectId,
    spaceId: who.spaceId,
    kind: 'task',
    title: 'Fix login',
    frame,
    data: { kind: 'task', status: 'todo', priority: 'medium' },
  },
]
const details: Record<string, Record<string, unknown>> = {
  'note-a': { labelColor: 'green', data: { kind: 'note', text: 'Build green\nAll checks pass' } },
  'note-b': { data: { kind: 'note', text: 'Open questions' } },
  'task-a': {
    labelColor: 'red',
    data: { kind: 'task', status: 'todo', priority: 'medium', requirement: 'Check the token' },
  },
}

function fixture(kind?: string) {
  const f = identityFixture()
  f.values['node.list'] = {
    projectId: who.projectId,
    spaceId: who.spaceId,
    nodes: kind ? listed.filter(node => node.kind === kind) : listed,
  }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    const node = listed.find(item => item.id === request?.payload?.nodeId)
    if (request?.id === 'node.get' && node) {
      await base(url, init)
      const id = node.id
      return new Response(
        JSON.stringify({ ok: true, value: { node: { ...node, ...details[id] } } }),
      )
    }
    return base(url, init)
  }
  return f
}
const reads = (f: ReturnType<typeof fixture>) =>
  f.requests
    .filter(r => r.id === 'node.get' && r.payload.nodeId !== who.nodeId)
    .map(r => r.payload.nodeId)

it('task list --fields labelColor reads the color node get shows', async () => {
  const f = fixture('task')
  expect(await run(['task', 'list', '--fields', 'id,labelColor'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes).toEqual([{ id: 'task-a', labelColor: 'red' }])
})

it('note list --fields text returns the full text, read per note within the limit', async () => {
  const f = fixture('note')
  expect(await run(['note', 'list', '--fields', 'id,text', '--limit', '1'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes).toEqual([
    { id: 'note-a', data: { text: 'Build green\nAll checks pass' } },
  ])
  expect(reads(f)).toEqual(['note-a'])
})

it('data.text and node list select the same detail fields', async () => {
  const f = fixture()
  expect(await run(['node', 'list', '--fields', 'id,data.text,labelColor'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes).toEqual([
    { id: 'note-a', data: { text: 'Build green\nAll checks pass' }, labelColor: 'green' },
    { id: 'note-b', data: { text: 'Open questions' } },
    { id: 'task-a', labelColor: 'red' },
  ])
})

it('the default row keeps preview and chars and reads no note', async () => {
  const f = fixture('note')
  expect(await run(['note', 'list'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes[0]).toEqual({
    id: 'note-a',
    title: 'Progress',
    space: 'Main',
    preview: 'Build green',
    chars: 25,
  })
  const summary = fixture('note')
  expect(await run(['note', 'list', '--fields', 'id,data.preview'], summary.io)).toBe(0)
  expect(reads(f)).toEqual([])
  expect(reads(summary)).toEqual([])
})

it('--limit 0 reads the detail field of every row, past the default limit', async () => {
  const f = identityFixture()
  const many = Array.from({ length: 55 }, (_, i) => ({ ...listed[0], id: `note-${i}` }))
  f.values['node.list'] = { projectId: who.projectId, spaceId: who.spaceId, nodes: many }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    const row = many.find(item => item.id === request?.payload?.nodeId)
    return row && request.id === 'node.get'
      ? new Response(JSON.stringify({ ok: true, value: { node: { ...row, labelColor: 'green' } } }))
      : base(url, init)
  }
  expect(await run(['note', 'list', '--fields', 'id,labelColor', '--limit', '0'], f.io)).toBe(0)
  const rows = JSON.parse(f.out()).nodes
  expect(rows).toHaveLength(55)
  expect(rows.every((row: { labelColor?: string }) => row.labelColor === 'green')).toBe(true)
})

it('a row whose detail read fails keeps its list fields and is named in detailUnavailable', async () => {
  const f = fixture('note')
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'node.get' && request.payload?.nodeId === 'note-b') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'node.not_found', message: 'Node not found.' },
        }),
      )
    }
    return base(url, init)
  }
  const code = await run(['note', 'list', '--fields', 'id,title,labelColor'], f.io)
  expect(code === 0 ? 0 : f.error()).toBe(0)
  const result = JSON.parse(f.out())
  expect(result.nodes).toEqual([
    { id: 'note-a', title: 'Progress', labelColor: 'green' },
    { id: 'note-b', title: 'Review' },
  ])
  expect(result.warnings).toEqual(['detail_unavailable'])
  expect(result.detailUnavailable).toEqual(['note-b'])
})

it('a detail read that fails for any other reason than a gone node fails the list', async () => {
  const f = fixture('note')
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'node.get' && request.payload?.nodeId === 'note-b') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'common.internal_error', message: 'Worker failed.' },
        }),
      )
    }
    return base(url, init)
  }
  expect(await run(['note', 'list', '--fields', 'id,title,labelColor'], f.io)).not.toBe(0)
  expect(f.out()).toBe('')
})

it.each(['changed', 'previous', 'revision', 'warnings', 'dryRun', 'pushed', 'placement'])(
  'the result key %s is never named absent on a node (single and bulk)',
  async key => {
    const { nodeFieldNotice } = await import('../../../src/app/cli/core/nodeFields')
    const { commands } = await import('../../../src/app/cli/commands')
    const terminal = { id: 'n1', kind: 'terminal', title: 'Shell', data: {} }
    for (const path of [
      'node update',
      'node create note',
      'node move',
      'node convert',
      'node delete',
      'task update',
      'note update',
      'terminal run',
    ]) {
      const spec = commands.find(c => c.path.join(' ') === path)!.render
      const options = { fields: `id,${key}` }
      expect(
        nodeFieldNotice({ changed: true, node: terminal }, options, spec),
        path,
      ).toBeUndefined()
      expect(
        nodeFieldNotice({ changed: true, nodes: [terminal, terminal] }, options, spec),
        path,
      ).toBeUndefined()
    }
  },
)

it('node writes keep the result keys named in --fields', async () => {
  const { render } = await import('../../../src/app/cli/core/render')
  const { commands } = await import('../../../src/app/cli/commands')
  const terminal = { id: 'n1', kind: 'terminal', title: 'Shell', data: {} }
  for (const path of ['node update', 'node move', 'task update', 'terminal run']) {
    const spec = commands.find(c => c.path.join(' ') === path)!.render
    const result = { changed: true, revision: 3, warnings: [], node: terminal }
    const out = JSON.parse(render(result, { fields: 'changed,revision,warnings' }, spec))
    expect(out, path).toMatchObject({ changed: true, revision: 3, warnings: [] })
  }
})
