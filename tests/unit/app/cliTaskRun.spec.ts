// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const task = {
  ...node,
  id: 'task-777777',
  kind: 'task',
  title: 'Review',
  status: null,
  data: {
    kind: 'task',
    requirement: 'Review the release notes',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null as string | null,
  },
}

function fixture(overrides: Partial<typeof task> = {}, agentStatus?: string) {
  const f = identityFixture(false)
  const value = { ...task, ...overrides }
  f.values['node.list'] = { projectId: project.id, nodes: [value] }
  f.values['node.get'] = { node: value }
  if (agentStatus) {
    const fetch = f.io.fetch
    f.io.fetch = async (url, init) => {
      const request = JSON.parse(String(init?.body))
      if (request.id === 'node.get' && request.payload.nodeId === 'agent-888888') {
        return new Response(
          JSON.stringify({
            ok: true,
            value: { node: { ...node, id: 'agent-888888', kind: 'agent', status: agentStatus } },
          }),
        )
      }
      return fetch(url, init)
    }
  }
  const sent = (id: string) => f.requests.filter(r => r.id === id).map(r => r.payload)
  return { ...f, sent }
}

it('starts an agent linked to the task in its Space with the requirement as prompt', async () => {
  const f = fixture()
  expect(await run(['task', 'run', '--task', 'Review', '--provider', 'codex'], f.io)).toBe(0)
  expect(f.sent('node.create')).toEqual([
    {
      kind: 'agent',
      space: { kind: 'spaceId', spaceId: space.id },
      data: { prompt: 'Review the release notes', provider: 'codex', taskNodeId: task.id },
    },
  ])
})

it('uses --prompt and the root canvas for a root task', async () => {
  const f = fixture({ spaceId: null })
  expect(await run(['task', 'run', '--task', task.id, '--prompt', 'Start with tests'], f.io)).toBe(
    0,
  )
  expect(f.sent('node.create')[0]).toMatchObject({
    projectId: project.id,
    data: { prompt: 'Start with tests', taskNodeId: task.id },
  })
  expect(f.sent('node.create')[0]).not.toHaveProperty('space')
})

it.each([
  ['running', 'already has a running agent'],
  ['exited', 'whose session ended (exited)'],
])('refuses a task whose linked agent is %s, before any create', async (status, message) => {
  const f = fixture({ data: { ...task.data, linkedAgentNodeId: 'agent-888888' } }, status)
  expect(await run(['task', 'run', '--task', task.id], f.io)).toBe(1)
  expect(f.error()).toMatchObject({ code: 'task.already_claimed' })
  expect(f.error().message).toContain(message)
  expect(f.error().message).toContain('Nothing was started.')
  expect(f.error().next).toEqual(
    status === 'running'
      ? ['opencove agent read --node agent-888888']
      : [
          `opencove task release --task ${task.id}`,
          `opencove task run --task ${task.id}`,
          'opencove agent restart --node agent-888888',
        ],
  )
  expect(f.sent('node.create')).toEqual([])
})

it("a refusal for a running agent offers the caller's own prompt, not the requirement", async () => {
  const f = fixture({ data: { ...task.data, linkedAgentNodeId: 'agent-888888' } }, 'running')
  expect(
    await run(
      ['task', 'run', '--task', task.id, '--prompt', "Only review the diff, it's small"],
      f.io,
    ),
  ).toBe(1)
  expect(f.error()).toMatchObject({ code: 'task.already_claimed' })
  expect(f.error().next).toEqual([
    'opencove agent read --node agent-888888',
    'opencove agent prompt --node agent-888888 --text "Only review the diff, it\'s small"',
  ])
  expect(f.sent('node.create')).toEqual([])
})

it('refuses a node that is not a task', async () => {
  const f = fixture({ kind: 'note', data: { kind: 'note' } as never })
  expect(await run(['task', 'run', '--task', task.id], f.io)).toBe(1)
  expect(f.sent('node.create')).toEqual([])
})

it('refuses --wait on a task with a blank requirement before any write', async () => {
  const f = fixture({ data: { ...task.data, requirement: '  ' } })
  expect(await run(['task', 'run', '--task', task.id, '--wait'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({ code: 'cli.usage' })
  expect(f.sent('node.create')).toEqual([])
})

it.each([[['--prompt', '']], [['--prompt', ' \n']], [['--prompt', '', '--wait']]])(
  'refuses a blank %j before connecting',
  async extra => {
    const f = fixture()
    expect(await run(['task', 'run', '--task', task.id, ...extra], f.io)).toBe(2)
    expect(f.error()).toMatchObject({ code: 'cli.usage' })
    expect(f.requests).toEqual([])
  },
)
