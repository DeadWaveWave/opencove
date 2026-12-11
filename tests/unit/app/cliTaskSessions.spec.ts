// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who } from './cliIdentity.helpers'

const sessions = [
  {
    id: 'record-1',
    provider: 'codex',
    sessionId: 'provider-1',
    model: null,
    directory: '/repo',
    startedAt: '2026-01-01T00:00:00.000Z',
    lastRunAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
    exitCode: null,
    status: null,
  },
]
const task = (id: string) => ({
  id,
  projectId: who.projectId,
  spaceId: who.spaceId,
  kind: 'task',
  title: 'Review',
  frame: { x: 0, y: 0, width: 200, height: 100 },
  data: { kind: 'task', requirement: 'Review', status: 'todo', priority: 'medium', tags: [] },
})

function fixture() {
  const f = identityFixture()
  f.values['node.list'] = {
    projectId: who.projectId,
    spaceId: who.spaceId,
    nodes: [task('task-111111')],
  }
  const detail = {
    node: {
      ...task('task-111111'),
      data: { ...task('task-111111').data, agentSessions: sessions },
    },
  }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'node.get' && request.payload.nodeId === 'task-111111') {
      await base(url, init)
      return new Response(JSON.stringify({ ok: true, value: detail }))
    }
    return base(url, init)
  }
  return f
}

it('keeps the default task list compact and reads no task details', async () => {
  const f = fixture()
  expect(await run(['task', 'list'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes[0]).toEqual({
    id: 'task-111111',
    title: 'Review',
    space: 'Main',
    status: 'todo',
    priority: 'medium',
  })
  expect(f.requests.some(r => r.id === 'node.get' && r.payload.nodeId === 'task-111111')).toBe(
    false,
  )
})

it('adds each task agent sessions with --full', async () => {
  const f = fixture()
  expect(await run(['task', 'list', '--full'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).nodes[0].data).toMatchObject({
    status: 'todo',
    agentSessions: sessions,
  })
  expect(
    f.requests.filter(r => r.id === 'node.get' && r.payload.nodeId === 'task-111111'),
  ).toHaveLength(1)
  const g = fixture()
  expect(await run(['task', 'list', '--full', '--fields', 'id,data.agentSessions'], g.io)).toBe(0)
  expect(JSON.parse(g.out()).nodes[0]).toEqual({
    id: 'task-111111',
    data: { agentSessions: sessions },
  })
})
