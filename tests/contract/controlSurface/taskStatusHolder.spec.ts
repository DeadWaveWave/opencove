// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { setup } from './taskMutationLineage.helpers'

// C12 (#949): a status written with node.update takes a held task out of "doing" only for its
// holder, an agent that started the holder, or a person; done releases the holder in one write.

type Fixture = ReturnType<typeof setup>
type Level = 'operator' | 'collaborator' | 'person'
type Answer = {
  ok: boolean
  value?: { changed: boolean; dryRun?: boolean; node: { data: Record<string, unknown> } }
  error?: { code: string; debugMessage?: string; details: Record<string, unknown> }
}

const nodeOf = (f: Fixture, id: string) => f.state().workspaces[0].nodes.find(n => n.id === id)!
const taskOf = (f: Fixture) => nodeOf(f, 'task').task as Record<string, unknown>

/** `holder` holds the task, as after `task claim`; the counters start after that. */
async function held(holder: string, status = 'doing') {
  const f = setup()
  expect(
    await f.invoke('task.claim', { taskNodeId: 'task', agentNodeId: holder }, true),
  ).toMatchObject({ ok: true })
  f.advance(s => {
    const task = s.workspaces[0].nodes.find(n => n.id === 'task')!
    task.task = { ...(task.task as object), status }
  })
  f.write.mockClear()
  return f
}

const update = (f: Fixture, level: Level, data: unknown, more: object = {}) => {
  const payload = { kind: 'task', nodeId: 'task', data, ...more }
  return (level === 'person'
    ? f.invoke('node.update', payload, true)
    : f.invokeAt(level, 'node.update', payload)) as unknown as Promise<Answer>
}

describe('who may take a held task out of doing', () => {
  it.each([
    ['person', 'unrelated'],
    ['collaborator', 'self'],
    ['collaborator', 'child'],
    ['collaborator', 'grandchild'],
    ['operator', 'self'],
    ['operator', 'grandchild'],
  ] as const)('%s, task held by %s: every status', async (level, holder) => {
    for (const status of ['todo', 'ai_done', 'done']) {
      // eslint-disable-next-line no-await-in-loop
      const f = await held(holder)
      // eslint-disable-next-line no-await-in-loop
      expect(await update(f, level, { status })).toMatchObject({ ok: true })
      expect(taskOf(f)).toMatchObject({
        status,
        linkedAgentNodeId: status === 'done' ? null : holder,
      })
    }
  })

  it.each(['sibling', 'unrelated'])(
    'a Collaborator is refused for a task held by %s: not_current_holder, and nothing changes',
    async holder => {
      for (const status of ['todo', 'ai_done', 'done']) {
        // eslint-disable-next-line no-await-in-loop
        const f = await held(holder)
        // eslint-disable-next-line no-await-in-loop
        const refused = await update(f, 'collaborator', { status }, { title: 'Renamed too' })
        expect(refused).toMatchObject({
          ok: false,
          error: {
            code: 'common.forbidden',
            details: {
              reason: 'not_current_holder',
              operationId: 'node.update',
              taskNodeId: 'task',
              holder: { nodeId: holder, title: 'Task' },
            },
          },
        })
        expect(refused.error!.details.message).toContain(`held by agent "Task" (${holder})`)
        expect(f.write).not.toHaveBeenCalled()
        expect(taskOf(f)).toMatchObject({ status: 'doing', linkedAgentNodeId: holder })
      }
    },
  )

  it('an Operator is stopped, not refused: the holder and the deliberate next step', async () => {
    for (const status of ['todo', 'ai_done', 'done']) {
      // eslint-disable-next-line no-await-in-loop
      const f = await held('unrelated')
      // eslint-disable-next-line no-await-in-loop
      const stopped = await update(f, 'operator', { status })
      expect(stopped).toMatchObject({
        ok: false,
        error: {
          code: 'task.already_claimed',
          details: {
            taskNodeId: 'task',
            holder: { nodeId: 'unrelated', title: 'Task' },
            next: [`opencove task release --task task --status ${status}`],
          },
        },
      })
      expect(stopped.error!.details.message).toMatch(/Nothing was changed\.$/)
      expect(f.write).not.toHaveBeenCalled()
      // The step it names works.
      expect(
        // eslint-disable-next-line no-await-in-loop
        await f.invokeAt('operator', 'task.release', { taskNodeId: 'task', status }),
      ).toMatchObject({ ok: true })
      expect(taskOf(f)).toMatchObject({ status, linkedAgentNodeId: null })
    }
  })

  // docs/cli/AGENT_ACCESS.md: a canvas terminal the person opened, known to run no agent, is a person's
  // shell. Every other terminal is a session like any other.
  it('the person’s own shell is a person; a terminal that a session started is not', async () => {
    const shell = { level: 'collaborator', setting: 'operator', hostsAgent: false } as const
    const write = (f: Fixture, personShell: boolean | undefined, status: string) =>
      f.invokeAs({ ...shell, personShell }, 'node.update', {
        kind: 'task',
        nodeId: 'task',
        data: { status },
      }) as unknown as Promise<Answer>

    for (const status of ['todo', 'ai_done', 'done']) {
      // eslint-disable-next-line no-await-in-loop
      const f = await held('unrelated')
      // eslint-disable-next-line no-await-in-loop
      expect(await write(f, true, status)).toMatchObject({ ok: true })
      expect(taskOf(f)).toMatchObject({
        status,
        linkedAgentNodeId: status === 'done' ? null : 'unrelated',
      })
    }
    for (const personShell of [false, undefined]) {
      // eslint-disable-next-line no-await-in-loop
      const f = await held('unrelated')
      // eslint-disable-next-line no-await-in-loop
      const refused = await write(f, personShell, 'done')
      expect(refused).toMatchObject({
        ok: false,
        error: { code: 'common.forbidden', details: { reason: 'not_current_holder' } },
      })
      // It could never use the Operator level, so it is not offered.
      expect(refused.error!.details.message).toContain('an agent this terminal did not start')
      expect(refused.error!.details.message).not.toContain('Operator')
      expect(taskOf(f)).toMatchObject({ status: 'doing', linkedAgentNodeId: 'unrelated' })
    }
  })

  it('a release from that shell follows the same rule', async () => {
    const f = await held('unrelated')
    const release = (personShell: boolean | undefined) =>
      f.invokeAs(
        { level: 'collaborator', setting: 'operator', hostsAgent: false, personShell },
        'task.release',
        { taskNodeId: 'task', status: 'todo' },
      )
    for (const personShell of [false, undefined]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await release(personShell)).toMatchObject({
        ok: false,
        error: { code: 'common.forbidden', details: { reason: 'not_current_holder' } },
      })
    }
    expect(await release(true)).toMatchObject({
      ok: true,
      value: { changed: true, status: { from: 'doing', to: 'todo' } },
    })
    expect(taskOf(f)).toMatchObject({ status: 'todo', linkedAgentNodeId: null })
  })

  it('a preview is refused as the write is', async () => {
    const f = await held('sibling')
    expect(await update(f, 'collaborator', { status: 'done' }, { dryRun: true })).toMatchObject({
      ok: false,
      error: { details: { reason: 'not_current_holder' } },
    })
    expect(await update(f, 'operator', { status: 'done' }, { dryRun: true })).toMatchObject({
      ok: false,
      error: { code: 'task.already_claimed' },
    })
  })

  it('fails closed when it cannot read who started the holder', async () => {
    const f = await held('grandchild')
    vi.mocked(f.store.nodeLineage!.readMany).mockRejectedValue(new Error('storage failed'))
    expect(await update(f, 'collaborator', { status: 'done' })).toMatchObject({
      ok: false,
      error: { code: 'persistence.unavailable' },
    })
    expect(f.write).not.toHaveBeenCalled()
  })
})

describe('what stays open to anyone who may edit the canvas', () => {
  it.each(['collaborator', 'operator'] as const)(
    '%s: other fields of a held task, and the status it has',
    async level => {
      const f = await held('unrelated')
      expect(
        await update(f, level, { status: 'doing', priority: 'high', requirement: 'Tests too' }),
      ).toMatchObject({ ok: true, value: { changed: true } })
      expect(taskOf(f)).toMatchObject({
        status: 'doing',
        priority: 'high',
        requirement: 'Tests too',
        linkedAgentNodeId: 'unrelated',
      })
    },
  )

  it('a task nobody holds, also when its link names a window that is gone or no agent', async () => {
    for (const link of [null, 'gone', 'task']) {
      const f = setup()
      f.advance(s => {
        const task = s.workspaces[0].nodes.find(n => n.id === 'task')!
        task.task = { ...(task.task as object), status: 'doing', linkedAgentNodeId: link }
      })
      // eslint-disable-next-line no-await-in-loop
      expect(await update(f, 'collaborator', { status: 'done' })).toMatchObject({ ok: true })
      expect(taskOf(f)).toMatchObject({ status: 'done', linkedAgentNodeId: null })
    }
  })

  // Nobody has to be a second reviewer, and nobody has to be the holder: the work is handed in.
  it.each(['collaborator', 'operator'] as const)(
    '%s: a task its holder set to ai_done becomes done, and is released',
    async level => {
      const f = await held('unrelated', 'ai_done')
      expect(await update(f, level, { status: 'done' })).toMatchObject({ ok: true })
      expect(taskOf(f)).toMatchObject({ status: 'done', linkedAgentNodeId: null })
    },
  )
})

describe('done releases the holder in the same write', () => {
  it('ends both sides of the link in one commit, and says so', async () => {
    const f = await held('self')
    const preview = await update(f, 'collaborator', { status: 'done' }, { dryRun: true })
    const done = await update(f, 'collaborator', { status: 'done' })
    for (const answer of [preview, done]) {
      expect(answer).toMatchObject({
        ok: true,
        value: {
          changed: true,
          node: { data: { status: 'done', linkedAgentNodeId: null } },
          previous: { data: { status: 'doing', linkedAgentNodeId: 'self' } },
        },
      })
    }
    expect(f.write).toHaveBeenCalledTimes(1)
    expect(nodeOf(f, 'self').agent).toMatchObject({ taskId: null })
    // The agent is free for its next task, and nothing else about its window changed.
    expect(await f.invoke('task.claim', { taskNodeId: 'task', agentNodeId: 'self' })).toMatchObject(
      { ok: true },
    )
  })

  it('leaves the agent alone when it already works on another task', async () => {
    const f = await held('self')
    f.advance(s => {
      s.workspaces[0].nodes.find(n => n.id === 'self')!.agent = { taskId: 'other-task' }
    })
    expect(await update(f, 'collaborator', { status: 'done' })).toMatchObject({ ok: true })
    expect(nodeOf(f, 'self').agent).toMatchObject({ taskId: 'other-task' })
  })

  it('releases a holder the app left on a done task, and is then a write of nothing', async () => {
    const f = await held('self', 'done')
    expect(await update(f, 'person', { status: 'done' })).toMatchObject({
      ok: true,
      value: { changed: true },
    })
    expect(taskOf(f)).toMatchObject({ status: 'done', linkedAgentNodeId: null })
    expect(await update(f, 'person', { status: 'done' })).toMatchObject({
      ok: true,
      value: { changed: false },
    })
  })

  it('keeps the link of a done task when the write says nothing about the status', async () => {
    const f = await held('self', 'done')
    expect(await update(f, 'person', { priority: 'low' })).toMatchObject({ ok: true })
    expect(taskOf(f)).toMatchObject({ status: 'done', linkedAgentNodeId: 'self' })
  })
})

describe('two callers cannot pass each other', () => {
  // The other agent claims the task between this caller's read and its write.
  const claimInBetween = (f: Fixture, holder: string) => {
    const write = f.write.getMockImplementation()!
    f.write.mockImplementationOnce(async (state, options) => {
      f.advance(s => {
        const task = s.workspaces[0].nodes.find(n => n.id === 'task')!
        task.task = { ...(task.task as object), status: 'doing', linkedAgentNodeId: holder }
      })
      return write(state, options)
    })
  }

  it.each([
    ['collaborator', { code: 'common.forbidden', details: { reason: 'not_current_holder' } }],
    ['operator', { code: 'task.already_claimed' }],
  ] as const)('%s: a claim that came first wins, and is named', async (level, error) => {
    const f = setup()
    claimInBetween(f, 'sibling')
    expect(await update(f, level, { status: 'done' })).toMatchObject({
      ok: false,
      error: { ...error, details: { holder: { nodeId: 'sibling' } } },
    })
    expect(taskOf(f)).toMatchObject({ status: 'doing', linkedAgentNodeId: 'sibling' })
  })

  it('a person’s done releases the agent that claimed in between', async () => {
    const f = setup()
    claimInBetween(f, 'sibling')
    expect(await update(f, 'person', { status: 'done' })).toMatchObject({ ok: true })
    expect(taskOf(f)).toMatchObject({ status: 'done', linkedAgentNodeId: null })
  })
})
