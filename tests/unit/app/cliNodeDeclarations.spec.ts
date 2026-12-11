// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, project, space } from './cliIdentity.helpers'

const sent = (f: ReturnType<typeof identityFixture>, id: string) =>
  f.requests.filter(request => request.id === id).map(request => request.payload)

it('reads a task requirement from --requirement-file on create and update', async () => {
  for (const action of ['create', 'update'] as const) {
    const f = identityFixture(false)
    f.io.readTextFile = vi.fn(async () => 'Review release notes\n')
    f.values['node.update'] = { revision: 2, node: { ...node, kind: 'task' } }
    const target = action === 'create' ? ['--space', space.id] : ['--node', node.id]
    // eslint-disable-next-line no-await-in-loop
    const code = await run(
      ['node', action, 'task', ...target, '--requirement-file', './requirement.md'],
      f.io,
    )
    expect(code).toBe(0)
    expect(sent(f, `node.${action}`)[0].data).toMatchObject({
      requirement: expect.stringContaining('Review release notes'),
    })
  }
})

it('resolves node create agent --task by name like other selectors', async () => {
  const f = identityFixture(false)
  const task = { ...node, id: 'task-777777', kind: 'task', title: 'Review' }
  f.values['node.list'] = { projectId: project.id, nodes: [node, task] }
  f.values['node.get'] = { node: task }
  expect(
    await run(['node', 'create', 'agent', '--space', space.id, '--task', 'Review'], f.io),
  ).toBe(0)
  expect(sent(f, 'node.create')[0].data).toMatchObject({ taskNodeId: 'task-777777' })
})

it.each([
  [['--full-access'], true],
  [['--no-full-access'], false],
  [['--full-access', 'false'], false],
])('treats node create agent %j as a boolean', async (flags, expected) => {
  const f = identityFixture(false)
  expect(await run(['node', 'create', 'agent', '--space', space.id, ...flags], f.io)).toBe(0)
  expect(sent(f, 'node.create')[0].data).toMatchObject({ agentFullAccess: expected })
})
