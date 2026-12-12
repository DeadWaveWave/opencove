// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const review = { id: 'space-999999', name: 'Review', directoryPath: '/repo', nodes: [] }
const frame = { x: 0, y: 0, width: 200, height: 100 }
const base = (id: string, kind: string, spaceId: string | null, title: string) => ({
  id,
  kind,
  title,
  projectId: project.id,
  spaceId,
  frame,
  spawnedBy: null,
  lineageDepth: 0,
  lineageStatus: 'root',
})
const taskNode = (id: string, spaceId: string | null, data: object = {}) => ({
  ...base(id, 'task', spaceId, `Task ${id}`),
  data: {
    kind: 'task',
    requirement: 'Ship it',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
    ...data,
  },
})
const run0 = { sessionId: 'session-1', startedAt: '2026-01-01T00:00:00.000Z', endedAt: null }
const nodes = [
  taskNode('task-a', space.id, { status: 'doing', tags: ['ui'], linkedAgentNodeId: 'agent-1' }),
  taskNode('task-b', review.id),
  taskNode('task-r', null),
  {
    ...base('note-a', 'note', space.id, 'Progress'),
    data: { kind: 'note', preview: 'Build green', chars: 120 },
  },
  {
    ...base('web-a', 'website', space.id, 'Preview'),
    data: { kind: 'website', url: 'http://localhost:5173/', pinned: false, sessionMode: 'shared' },
  },
  {
    ...base('web-b', 'website', space.id, 'Docs'),
    data: { kind: 'website', url: 'https://example.com/', pinned: true, sessionMode: 'shared' },
  },
  {
    ...base(node.id, 'terminal', space.id, 'Shell'),
    data: { kind: 'terminal' },
    terminal: { ...run0, state: 'running', exitCode: null, command: null },
  },
  {
    ...base('term-b', 'terminal', review.id, 'Tests'),
    data: { kind: 'terminal' },
    terminal: { ...run0, state: 'exited', exitCode: 1, command: 'npm test' },
  },
]

/** node.list answers like the Worker: by Space, or by project. */
function fixture(listed: object[] = nodes) {
  const f = identityFixture()
  f.values['space.list'] = { projectId: project.id, spaces: [space, review] }
  const original = f.io.fetch
  f.io.fetch = (async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    if (body?.id !== 'node.list') {
      return original(url, init)
    }
    f.requests.push(body)
    const p = body.payload as { kind?: string; space?: { spaceId: string } }
    const spaceId = p.space?.spaceId ?? null
    const value = {
      projectId: project.id,
      spaceId,
      revision: 7,
      nodes: (listed as Array<{ kind: string; spaceId: string | null }>)
        .filter(entry => !p.kind || entry.kind === p.kind)
        .filter(entry => spaceId === null || entry.spaceId === spaceId),
    }
    return new Response(JSON.stringify({ ok: true, value }))
  }) as typeof fetch
  return { ...f, json: () => JSON.parse(f.out()) }
}

const scopeMain = {
  project: { id: project.id, name: project.name },
  space: { id: space.id, name: space.name },
}

describe('kind lists print compact rows', () => {
  it('task list: id, title, Space name, status, priority, tags and agent when set', async () => {
    const f = fixture()
    expect(await run(['task', 'list', '--project', '@self'], f.io)).toBe(0)
    expect(f.json()).toEqual({
      scope: { project: scopeMain.project, space: null },
      elsewhere: 0,
      revision: 7,
      nodes: [
        {
          id: 'task-a',
          title: 'Task task-a',
          space: 'Main',
          status: 'doing',
          priority: 'medium',
          tags: ['ui'],
          agent: 'agent-1',
        },
        { id: 'task-b', title: 'Task task-b', space: 'Review', status: 'todo', priority: 'medium' },
        { id: 'task-r', title: 'Task task-r', space: null, status: 'todo', priority: 'medium' },
      ],
    })
  })

  it('reads Space names from the scope without another request inside one Space', async () => {
    const f = fixture()
    expect(await run(['task', 'list'], f.io)).toBe(0)
    expect(f.json()).toMatchObject({ scope: scopeMain, elsewhere: 2, nodes: [{ space: 'Main' }] })
    expect(f.requests.some(r => r.id === 'space.list')).toBe(false)
  })

  it('note list: preview and chars', async () => {
    const f = fixture()
    expect(await run(['note', 'list'], f.io)).toBe(0)
    expect(f.json().nodes).toEqual([
      { id: 'note-a', title: 'Progress', space: 'Main', preview: 'Build green', chars: 120 },
    ])
  })

  it('website list: url, pinned only when true', async () => {
    const f = fixture()
    expect(await run(['website', 'list'], f.io)).toBe(0)
    expect(f.json().nodes).toEqual([
      { id: 'web-a', title: 'Preview', space: 'Main', url: 'http://localhost:5173/' },
      { id: 'web-b', title: 'Docs', space: 'Main', url: 'https://example.com/', pinned: true },
    ])
  })

  it('terminal list: state, exitCode and command only when set', async () => {
    const f = fixture()
    expect(await run(['terminal', 'list', '--project', '@self'], f.io)).toBe(0)
    expect(f.json()).toEqual({
      scope: { project: scopeMain.project, space: null },
      elsewhere: 0,
      terminals: [
        { id: node.id, title: 'Shell', space: 'Main', state: 'running' },
        {
          id: 'term-b',
          title: 'Tests',
          space: 'Review',
          state: 'exited',
          exitCode: 1,
          command: 'npm test',
        },
      ],
    })
  })

  it('terminal list: stopped: true marks a terminal that terminal stop ended', async () => {
    const stopped = {
      ...base('term-c', 'terminal', space.id, 'Server'),
      data: { kind: 'terminal' },
      terminal: { ...run0, state: 'exited', exitCode: null, stopped: true, command: 'npm start' },
    }
    const f = fixture([...nodes, stopped])
    expect(await run(['terminal', 'list'], f.io)).toBe(0)
    const rows = f.json().terminals
    expect(rows.find((row: { id: string }) => row.id === 'term-c')).toEqual({
      id: 'term-c',
      title: 'Server',
      space: 'Main',
      state: 'exited',
      stopped: true,
      command: 'npm start',
    })
    // Omitted otherwise.
    expect(rows.find((row: { id: string }) => row.id === node.id)).not.toHaveProperty('stopped')
    // The table reads "stopped", not an exit without a code; --fields can name it.
    const t = fixture([...nodes, stopped])
    expect(await run(['terminal', 'list', '-o', 'table'], t.io)).toBe(0)
    const line = t
      .out()
      .split('\n')
      .find(row => row.startsWith('term-c'))
    expect(line?.split(/\s{2,}/)).toEqual(['term-c', 'Server', 'Main', 'stopped', 'npm start'])
    const g = fixture([...nodes, stopped])
    expect(await run(['terminal', 'list', '--fields', 'id,state,stopped'], g.io)).toBe(0)
    expect(g.json().terminals.at(-1)).toEqual({ id: 'term-c', state: 'exited', stopped: true })
  })

  it('--full prints the full node rows with the Space name added', async () => {
    const f = fixture()
    expect(await run(['website', 'list', '--full'], f.io)).toBe(0)
    const out = f.json()
    expect(out).toMatchObject({ projectId: project.id, spaceId: space.id, scope: scopeMain })
    expect(out.nodes[0]).toEqual({ ...nodes[4], space: 'Main' })
    const g = fixture()
    expect(await run(['terminal', 'list', '--full'], g.io)).toBe(0)
    expect(g.json().terminals[0]).toMatchObject({
      projectId: project.id,
      spaceId: space.id,
      space: 'Main',
      sessionId: 'session-1',
      startedAt: run0.startedAt,
      endedAt: null,
      exitCode: null,
      command: null,
    })
  })

  it('--fields projects from the full row, including the Space name', async () => {
    const f = fixture()
    expect(await run(['task', 'list', '--fields', 'id,data.requirement,space'], f.io)).toBe(0)
    expect(f.json().nodes).toEqual([
      { id: 'task-a', data: { requirement: 'Ship it' }, space: 'Main' },
    ])
  })

  it('-o table shows the compact columns with SPACE', async () => {
    const f = fixture()
    expect(await run(['task', 'list', '--project', '@self', '-o', 'table'], f.io)).toBe(0)
    const [header, first] = f.out().split('\n')
    expect(header.split(/\s+/)).toEqual([
      'ID',
      'TITLE',
      'SPACE',
      'STATUS',
      'PRIORITY',
      'TAGS',
      'AGENT',
    ])
    expect(first.split(/\s+/)).toEqual([
      'task-a',
      'Task',
      'task-a',
      'Main',
      'doing',
      'medium',
      '["ui"]',
      'agent-1',
    ])
    const n = fixture()
    expect(await run(['note', 'list', '-o', 'table'], n.io)).toBe(0)
    expect(n.out().split('\n')[0].split(/\s+/)).toEqual([
      'ID',
      'TITLE',
      'SPACE',
      'PREVIEW',
      'CHARS',
    ])
    const w = fixture()
    expect(await run(['website', 'list', '-o', 'table'], w.io)).toBe(0)
    expect(w.out().split('\n')[0].split(/\s+/)).toEqual(['ID', 'TITLE', 'SPACE', 'URL', 'PINNED'])
    const t = fixture()
    expect(await run(['terminal', 'list', '-o', 'table'], t.io)).toBe(0)
    expect(t.out().split('\n')[0].split(/\s+/)).toEqual([
      'ID',
      'TITLE',
      'SPACE',
      'STATE',
      'EXITCODE',
      'COMMAND',
    ])
  })

  it('note list -o table says previews are first lines when one is shorter than its note', async () => {
    const f = fixture()
    expect(await run(['note', 'list', '-o', 'table'], f.io)).toBe(0)
    expect(f.out().trimEnd().split('\n').at(-1)).toBe(
      'Previews are first lines; whole text: opencove note get <note>',
    )
    const whole = fixture([
      { ...nodes[3], data: { kind: 'note', preview: 'Build green', chars: 11 } },
    ])
    expect(await run(['note', 'list', '-o', 'table'], whole.io)).toBe(0)
    expect(whole.out()).not.toContain('Previews are first lines')
  })

  it('twenty tasks print in under 3,000 characters by default', async () => {
    const uuid = (i: number) => `0f1e2d3c-4b5a-4968-8778-${String(i).padStart(12, '0')}`
    const twenty = Array.from({ length: 20 }, (_, i) => ({
      ...taskNode(uuid(i), space.id, { requirement: 'Review the change and report findings' }),
      title: `Review step ${i + 1}`,
      projectId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    }))
    const f = fixture(twenty)
    expect(await run(['task', 'list'], f.io)).toBe(0)
    expect(f.json().nodes).toHaveLength(20)
    expect(f.out().length).toBeLessThan(3000)
  })
})
