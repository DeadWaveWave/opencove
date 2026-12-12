// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { render } from '../../../src/app/cli/core/render'
import { commands } from '../../../src/app/cli/commands'
import type { RenderSpec } from '../../../src/app/cli/core/command'
import { identityFixture, project, space } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 160 }
const at = (id: string, kind: string, title: string, data: object, extra: object = {}) => ({
  id,
  projectId: project.id,
  spaceId: space.id,
  kind,
  title,
  frame,
  spawnedBy: null,
  lineageDepth: 0,
  lineageStatus: 'root',
  ...extra,
  data: { kind, ...data },
})
const task = (id: string, title: string, status: string, requirement = 'Check it') =>
  at(id, 'task', title, { requirement, status, priority: 'medium', tags: [] })
const nodes = [
  task('node-task01', 'Fix login', 'todo', 'Users can sign in again'),
  task('node-task02', 'Write docs', 'doing'),
  at('node-note01', 'note', 'Progress', { text: 'Build green' }),
  at('node-agent1', 'agent', 'codex · Fix login', { provider: 'codex' }, { status: 'running' }),
]

/** A Worker double: node.list answers the nodes of the requested kind, node.get by ID. */
function fixture(listed = nodes) {
  const f = identityFixture(true)
  const original = f.io.fetch!
  f.io.fetch = async (url, init) => {
    const request = JSON.parse(String(init?.body ?? '{}'))
    if (request.id === 'node.list') {
      const kind = request.payload?.kind as string | undefined
      const value = {
        projectId: project.id,
        spaceId: space.id,
        revision: 4,
        nodes: listed.filter(item => !kind || item.kind === kind),
      }
      return new Response(JSON.stringify({ ok: true, value }))
    }
    const byId = listed.find(item => item.id === request.payload?.nodeId)
    if (request.id === 'node.get' && byId) {
      return new Response(JSON.stringify({ ok: true, value: { node: byId } }))
    }
    return original(url, init)
  }
  let err = ''
  f.io.stderr.write = s => {
    err += s
  }
  return { ...f, err: () => err }
}

async function outcome(argv: string[]) {
  const f = fixture()
  const code = await run(argv, f.io)
  return { code, out: f.out(), err: f.err() }
}

describe('I3: a content name is read where the CLI knows what was meant', () => {
  it('note get Progress --fields text reads data.text', async () => {
    const { code, out, err } = await outcome(['note', 'get', 'Progress', '--fields', 'text'])
    expect(code).toBe(0)
    expect(JSON.parse(out)).toEqual({ node: { data: { text: 'Build green' } } })
    expect(err).toBe('')
  })

  it('task get "Fix login" --fields requirement,status reads both from data', async () => {
    const { code, out, err } = await outcome([
      'task',
      'get',
      'Fix login',
      '--fields',
      'requirement,status',
    ])
    expect(code).toBe(0)
    expect(JSON.parse(out)).toEqual({
      node: { data: { requirement: 'Users can sign in again', status: 'todo' } },
    })
    expect(err).toBe('')
  })

  it('task list --fields title,status answers each task with its data.status', async () => {
    const { code, out, err } = await outcome(['task', 'list', '--fields', 'title,status'])
    expect(code).toBe(0)
    expect(JSON.parse(out).nodes).toEqual([
      { title: 'Fix login', data: { status: 'todo' } },
      { title: 'Write docs', data: { status: 'doing' } },
    ])
    expect(err).toBe('')
  })
})

describe('I2: a row that has the field keeps it; nothing is answered with another field', () => {
  it('node list --fields title,status: the agent keeps its run state, the task reads data', async () => {
    const { code, out, err } = await outcome(['node', 'list', '--fields', 'title,status'])
    expect(code).toBe(0)
    expect(JSON.parse(out).nodes).toEqual([
      { title: 'Fix login', data: { status: 'todo' } },
      { title: 'Write docs', data: { status: 'doing' } },
      { title: 'Progress' },
      { title: 'codex · Fix login', status: 'running' },
    ])
    // Only the row with neither status nor data.status is noticed.
    expect(err).toContain('status (note)')
    expect(err).not.toContain('(task)')
  })

  it('node list --fields title,status -o table answers each row as JSON does', async () => {
    const { code, out } = await outcome(['node', 'list', '--fields', 'title,status', '-o', 'table'])
    expect(code).toBe(0)
    const rows = out.split('\n')
    expect(rows.find(row => row.startsWith('Fix login'))).toMatch(/\btodo$/)
    expect(rows.find(row => row.startsWith('Write docs'))).toMatch(/\bdoing$/)
    expect(rows.find(row => row.startsWith('codex · Fix login'))).toMatch(/\brunning$/)
  })

  it('a row with the requested top-level field projects byte-identically to data-less rows', () => {
    const spec = commands.find(c => c.path.join(' ') === 'node list')!.render!
    const agent = nodes[3]
    const alone = render({ nodes: [agent] }, { fields: 'title,status' }, spec)
    expect(alone).toBe(
      JSON.stringify({ nodes: [{ title: agent.title, status: 'running' }] }) + '\n',
    )
    const withData = render(
      { nodes: [{ ...agent, data: { ...agent.data, status: 'other' } }] },
      { fields: 'title,status' },
      spec,
    )
    expect(withData).toBe(alone)
  })
})

describe('I4: unknown names and lateral aliases are refused as today', () => {
  it.each([
    ['bogus', 'Unknown fields: bogus.', undefined],
    ['nodeId', 'Unknown fields: nodeId.', '"nodeId" is "id" here.'],
  ])('node get --fields %s', async (fields, message, hint) => {
    const { code, out, err } = await outcome(['node', 'get', 'Progress', '--fields', fields])
    expect(code).toBe(2)
    expect(out).toBe('')
    const error = JSON.parse(err.trim()).error
    expect(error.code).toBe('cli.usage')
    expect(error.message).toContain(message)
    expect(error.hint).toBe(hint)
  })
})

function sampleValue(spec: RenderSpec, name: string): unknown {
  const row = { id: 'node-1', title: 'Review', status: 'running', data: { [name]: 'content' } }
  const other = { id: 'node-2', title: 'Progress', data: {} }
  const itemKey = spec.listKey ?? spec.itemKey
  const listed = spec.listKey || spec.list ? [row, other] : row
  return itemKey ? { [itemKey]: listed } : listed
}

describe('I1: --fields <name> and --fields data.<name> print the same', () => {
  const cases = commands.flatMap(command => {
    const spec = command.render
    if (!spec?.fields || spec.rawPaths) {
      return []
    }
    return spec.fields
      .filter(field => field.startsWith('data.'))
      .map(field => field.slice('data.'.length))
      .filter(name => !spec.fields!.includes(name))
      .map(name => ({ path: command.path.join(' '), name, spec }))
  })

  it('covers the node commands', () => {
    const paths = new Set(cases.map(item => item.path))
    for (const path of ['node get', 'node list', 'note get', 'task get', 'task list']) {
      expect(paths).toContain(path)
    }
  })

  it.each(cases.map(item => [item.path, item.name, item.spec] as const))(
    '%s --fields %s',
    (_path, name, spec) => {
      const value = sampleValue(spec, name)
      expect(render(value, { fields: name }, spec)).toBe(
        render(value, { fields: `data.${name}` }, spec),
      )
    },
  )
})
