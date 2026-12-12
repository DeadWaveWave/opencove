// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fixture, now } from './nodeControlTask.fixture'
import {
  claimTask,
  releaseTask,
} from '../../../src/contexts/workspace/application/nodeControl/nodeTaskMutations'
import { appendNote } from '../../../src/contexts/workspace/application/nodeControl/nodeNoteAppend'
import type { NodeControlNode } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { createAppErrorDescriptor } from '../../../src/shared/errors/appError'

function setup() {
  const f = fixture()
  f.advance(s => {
    const w = s.workspaces[0]
    for (const id of ['a', 'b']) {
      w.nodes.push({
        ...structuredClone(w.nodes[0]),
        id,
        title: id,
        kind: 'agent',
        agent: { taskId: null },
      })
      w.spaces[0].nodeIds.push(id)
    }
    w.nodes.push({ ...structuredClone(w.nodes[0]), id: 'note', kind: 'note', task: { text: '' } })
  })
  const authority = { projectId: 'project', nodeId: 'a' }
  return {
    ...f,
    authority,
    claim: (agentNodeId = 'a') =>
      claimTask({ store: f.store, now, input: { taskNodeId: 'task', agentNodeId } }),
    release: (grant = true) =>
      releaseTask({
        store: f.store,
        now,
        authority: grant ? authority : undefined,
        input: { taskNodeId: 'task', status: 'ai_done' },
      }),
    append: (text: string) =>
      appendNote({ store: f.store, input: { nodeId: 'note', text }, authority }),
    node: (id: string): NodeControlNode =>
      f
        .state()
        .workspaces.flatMap(w => w.nodes)
        .find(n => n.id === id)!,
  }
}

// Hold both first snapshots at the write boundary, then allow real revision checks.
function barrier(f: ReturnType<typeof setup>) {
  const write = f.write.getMockImplementation()!
  let count = 0
  let open!: () => void
  const ready = new Promise<void>(resolve => {
    open = resolve
  })
  f.write.mockImplementation(async (s, o) => {
    if (++count <= 2) {
      if (count === 2) {
        open()
      }
      await ready
    }
    return write(s, o)
  })
}

describe('task relationship CAS', () => {
  it.each(['missing', 'non-agent'])('replaces a structurally stale %s holder', async stale => {
    const f = setup()
    f.node('task').task = {
      ...(f.node('task').task as object),
      linkedAgentNodeId: stale === 'missing' ? 'gone' : 'note',
    }
    expect(await f.claim()).toMatchObject({ changed: true })
  })
  it('does not steal from an exited agent or require runtime observation', async () => {
    const f = setup()
    await f.claim('b')
    f.node('b').status = 'exited'
    await expect(f.claim()).rejects.toMatchObject({ code: 'task.already_claimed' })
  })
  it('permits a root-to-root claim and repairs a self-held task without changing lastRunAt', async () => {
    const f = setup()
    f.advance(s => {
      s.workspaces[0].spaces[0].nodeIds = []
    })
    await f.claim()
    const lastRunAt = (f.node('task').task as Record<string, unknown>).lastRunAt
    f.node('task').task = { ...(f.node('task').task as object), status: 'todo' }
    f.node('a').agent = { taskId: null }
    expect(
      await claimTask({
        store: f.store,
        now: new Date('2026-11-13T00:00:00Z'),
        input: { taskNodeId: 'task', agentNodeId: 'a' },
      }),
    ).toMatchObject({ changed: true })
    expect(f.node('task').task).toMatchObject({
      lastRunAt,
      status: 'doing',
      updatedAt: '2026-11-13T00:00:00.000Z',
    })
  })
  it('requires an explicit agent from a user, and defaults release to todo', async () => {
    const f = setup()
    await expect(
      claimTask({ store: f.store, now, input: { taskNodeId: 'task' } }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })
    await f.claim()
    expect(await releaseTask({ store: f.store, now, input: { taskNodeId: 'task' } })).toMatchObject(
      { node: { data: { status: 'todo' } } },
    )
  })
  it('commits reciprocal state and preserves timestamps on a checked idempotent claim', async () => {
    const f = setup()
    const first = await f.claim()
    expect(first).toMatchObject({
      changed: true,
      node: { data: { status: 'doing', linkedAgentNodeId: 'a' } },
    })
    expect(f.node('a').agent).toMatchObject({ taskId: 'task' })
    const before = structuredClone(f.node('task'))
    expect(await f.claim()).toMatchObject({ changed: false })
    expect(f.node('task')).toEqual(before)
    expect(f.write).toHaveBeenCalledTimes(2)
  })
  it('allows only one competing holder and reports the winner', async () => {
    const f = setup()
    barrier(f)
    const results = await Promise.allSettled([f.claim('a'), f.claim('b')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const loser = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    const holder = (f.node('task').task as { linkedAgentNodeId: string }).linkedAgentNodeId
    expect(loser.reason).toMatchObject({
      code: 'task.already_claimed',
      details: { taskNodeId: 'task', holder: { nodeId: holder, title: holder } },
    })
  })
  it('allows only one of two creators to commit', async () => {
    const f = setup()
    barrier(f)
    const results = await Promise.allSettled([f.run(), f.run()])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(f.runtime.launchAgent).toHaveBeenCalledTimes(2)
    expect(f.runtime.killSession).toHaveBeenCalledTimes(1)
  })
  it('arbitrates creator versus claim at the same revision', async () => {
    const f = setup()
    barrier(f)
    const results = await Promise.allSettled([f.run(), f.claim()])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
  })
  it.each(['deleted', 'kind', 'project', 'space'])(
    'revalidates %s after conflict',
    async scenario => {
      const f = setup(),
        write = f.write.getMockImplementation()!
      f.write.mockImplementationOnce(async (s, o) => {
        f.advance(state => {
          const w = state.workspaces[0]
          if (scenario === 'deleted') {
            w.nodes = w.nodes.filter(n => n.id !== 'task')
          }
          if (scenario === 'kind') {
            w.nodes[0].kind = 'note'
          }
          if (scenario === 'project') {
            state.workspaces.push({
              ...structuredClone(w),
              id: 'other',
              nodes: [w.nodes[0]],
              spaces: [],
            })
            w.nodes.shift()
          }
          if (scenario === 'space') {
            w.spaces[0].nodeIds = w.spaces[0].nodeIds.filter(id => id !== 'task')
          }
        })
        return write(s, o)
      })
      await expect(f.claim()).rejects.toMatchObject({
        code: scenario === 'deleted' ? 'node.not_found' : 'common.invalid_input',
      })
      expect(f.write).toHaveBeenCalledTimes(1)
    },
  )
  it('rechecks the holder before releasing after a conflict', async () => {
    const f = setup()
    await f.claim()
    const write = f.write.getMockImplementation()!
    f.write.mockImplementationOnce(async (s, o) => {
      f.advance(() => {
        f.node('task').task = { ...(f.node('task').task as object), linkedAgentNodeId: 'b' }
      })
      return write(s, o)
    })
    await expect(f.release()).rejects.toMatchObject({
      code: 'common.forbidden',
      details: { reason: 'not_current_holder', holder: { nodeId: 'b' } },
    })
  })
  it('releases after a Space move without touching history or another reciprocal link', async () => {
    const f = setup()
    await f.claim()
    f.advance(s => {
      s.workspaces[0].spaces[0].nodeIds = ['b']
      f.node('a').agent = { taskId: 'other' }
      f.node('task').task = {
        ...(f.node('task').task as object),
        agentSessions: [{ id: 'history' }],
      }
    })
    const result = await f.release()
    expect(result).toMatchObject({
      changed: true,
      node: { data: { linkedAgentNodeId: null, status: 'ai_done' } },
    })
    expect(f.node('task').task).toMatchObject({
      agentSessions: [{ id: 'history' }],
      lastRunAt: now.toISOString(),
    })
    expect(f.node('a').agent).toEqual({ taskId: 'other' })
    await expect(f.release()).rejects.toMatchObject({ code: 'common.forbidden' })
    expect(await f.release(false)).toMatchObject({ changed: false })
  })
  it('clears the applicable reciprocal field only', async () => {
    const f = setup()
    await f.claim()
    await f.release()
    expect(f.node('a').agent).toEqual({ taskId: null })
  })
  it('defaults claim to authenticated identity and rejects impersonation and foreign projects', async () => {
    const f = setup()
    const call = (agentNodeId?: string, authority = f.authority) =>
      claimTask({ store: f.store, now, authority, input: { taskNodeId: 'task', agentNodeId } })
    await expect(call('b')).rejects.toMatchObject({ code: 'common.forbidden' })
    await expect(call('a', { ...f.authority, projectId: 'foreign' })).rejects.toMatchObject({
      code: 'common.forbidden',
    })
    expect(await call()).toMatchObject({ changed: true })
  })
  it('does not treat an existing self-link as acquisition of a second task', async () => {
    const f = setup()
    await f.claim()
    f.advance(s =>
      s.workspaces[0].nodes.push({ ...structuredClone(f.node('task')), id: 'legacy-duplicate' }),
    )
    expect(await f.claim()).toMatchObject({ changed: false })
    expect(f.node('legacy-duplicate').task).toMatchObject({ linkedAgentNodeId: 'a' })
  })
  it('refuses a second task but ignores stale agent.taskId', async () => {
    const f = setup()
    f.node('a').agent = { taskId: 'gone' }
    await f.claim()
    f.advance(s =>
      s.workspaces[0].nodes.push({ ...structuredClone(f.node('task')), id: 'second', task: {} }),
    )
    await expect(
      claimTask({ store: f.store, now, input: { taskNodeId: 'second', agentNodeId: 'a' } }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })
  })
  it('retries unrelated conflicts, but stops at three attempts or any non-conflict error', async () => {
    const f = setup(),
      write = f.write.getMockImplementation()!
    f.write.mockImplementationOnce(async (s, o) => {
      f.advance(state => {
        state.workspaces[0].name = 'renamed'
      })
      return write(s, o)
    })
    await f.claim()
    expect(f.state().workspaces[0].name).toBe('renamed')
    f.write.mockClear().mockResolvedValue({
      ok: false,
      reason: 'unknown',
      error: createAppErrorDescriptor('persistence.invalid_state', {
        debugMessage: 'App state revision conflict (test)',
      }),
    })
    await expect(f.claim()).rejects.toMatchObject({ code: 'persistence.invalid_state' })
    expect(f.write).toHaveBeenCalledTimes(3)
    f.write.mockClear().mockResolvedValue({
      ok: false,
      reason: 'io',
      error: createAppErrorDescriptor('persistence.io_failed'),
    })
    await expect(f.claim()).rejects.toMatchObject({ code: 'persistence.io_failed' })
    expect(f.write).toHaveBeenCalledTimes(1)
  })
  it('honors revocation immediately before commit', async () => {
    const f = setup(),
      assertActive = vi
        .fn()
        .mockImplementationOnce(() => {})
        .mockImplementation(() => {
          throw new Error('revoked')
        })
    await expect(
      claimTask({
        store: f.store,
        now,
        input: { taskNodeId: 'task', agentNodeId: 'a' },
        assertActive,
      }),
    ).rejects.toThrow('revoked')
    expect(f.write).not.toHaveBeenCalled()
  })
})

describe('task claim and release: who may act for whom, and where', () => {
  const operator = { projectId: 'project', nodeId: 'a', anyProject: true, hostsAgent: true }
  const collaborator = { projectId: 'project', nodeId: 'a', hostsAgent: true }
  const claimAs = (
    f: ReturnType<typeof setup>,
    authority: Parameters<typeof claimTask>[0]['authority'],
    agentNodeId?: string,
  ) => claimTask({ store: f.store, now, authority, input: { taskNodeId: 'task', agentNodeId } })

  it('lets an Operator-level agent claim and release for a peer, keeping every other rule', async () => {
    const f = setup()
    expect(await claimAs(f, operator, 'b')).toMatchObject({
      changed: true,
      node: { data: { linkedAgentNodeId: 'b', status: 'doing' } },
    })
    // Still one holder: the peer holds it, so the Operator cannot claim it for itself.
    await expect(claimAs(f, operator)).rejects.toMatchObject({ code: 'task.already_claimed' })
    expect(
      await releaseTask({
        store: f.store,
        now,
        authority: operator,
        input: { taskNodeId: 'task', status: 'todo' },
      }),
    ).toMatchObject({ changed: true, node: { data: { linkedAgentNodeId: null } } })
    expect(f.node('b').agent).toEqual({ taskId: null })
  })

  it('refuses a Collaborator with the Operator sentence and the fact that the agent can claim itself', async () => {
    const f = setup()
    const refused = claimAs(f, collaborator, 'b')
    await expect(refused).rejects.toMatchObject({
      code: 'common.forbidden',
      details: { reason: 'agent_identity_mismatch' },
    })
    const message = String(
      ((await refused.catch(e => e)) as { details: { message: string } }).details.message,
    )
    expect(message).toMatch(/Operator agent control level/)
    expect(message).toMatch(/that agent can also claim it itself/)
    expect(message).toMatch(/Nothing was changed\.$/)
    await claimAs(f, undefined, 'b')
    const release = releaseTask({
      store: f.store,
      now,
      authority: collaborator,
      input: { taskNodeId: 'task' },
    })
    const released = (await release.catch(e => e)) as { details: Record<string, unknown> }
    expect(released.details).toMatchObject({
      reason: 'not_current_holder',
      holder: { nodeId: 'b' },
    })
    expect(String(released.details.message)).toMatch(/Operator agent control level/)
    expect(f.write).toHaveBeenCalledTimes(1)
  })

  it('never offers the Operator level to a caller that hosts no agent, nor acts for a grant without a node', async () => {
    const f = setup()
    const plain = { projectId: 'project', nodeId: 'a', hostsAgent: false }
    const refused = (await claimAs(f, plain, 'b').catch(e => e)) as {
      details: { message: string }
    }
    expect(refused.details.message).toMatch(/this terminal did not start/)
    expect(refused.details.message).not.toMatch(/Operator/)
    await expect(
      claimAs(f, { projectId: 'project', nodeId: null, hostsAgent: false }, 'b'),
    ).rejects.toMatchObject({ code: 'common.forbidden' })
    await expect(
      claimAs(f, { ...operator, nodeId: null, hostsAgent: false }, 'b'),
    ).rejects.toMatchObject({ code: 'common.forbidden' })
    expect(f.write).not.toHaveBeenCalled()
  })

  it('names both Spaces when the task and the agent are in different Spaces', async () => {
    const f = setup()
    f.advance(s => {
      const w = s.workspaces[0]
      w.spaces[0].nodeIds = w.spaces[0].nodeIds.filter(id => id !== 'task')
      w.spaces.push({
        ...structuredClone(w.spaces[0]),
        id: 'review',
        name: 'Review',
        nodeIds: ['task'],
      })
      w.nodes.find(n => n.id === 'task')!.title = 'Update deps'
      w.nodes.find(n => n.id === 'a')!.title = 'Lead'
    })
    const refused = (await claimAs(f, operator).catch(e => e)) as {
      code: string
      debugMessage: string
      details: unknown
    }
    expect(refused.code).toBe('common.invalid_input')
    expect(refused.debugMessage).toBe(
      'Task "Update deps" is in Space "Review"; agent "Lead" is in Space "Main". An agent claims tasks in its own Space. Moving the task changes the person\'s canvas. Nothing was changed.',
    )
    expect(refused.details).toEqual({
      reason: 'different_space',
      task: { id: 'task', title: 'Update deps', space: { id: 'review', name: 'Review' } },
      agent: { id: 'a', title: 'Lead', space: { id: 'space', name: 'Main' } },
    })
    f.advance(s => {
      s.workspaces[0].spaces[0].nodeIds = []
    })
    const rootAgent = (await claimAs(f, undefined, 'a').catch(e => e)) as {
      debugMessage: string
      details: { agent: { space: unknown } }
    }
    expect(rootAgent.debugMessage).toMatch(/agent "Lead" is on the root canvas\./)
    expect(rootAgent.details.agent.space).toBeNull()
    expect(f.write).not.toHaveBeenCalled()
  })

  it('names the node and its kind when the chosen agent is not an agent', async () => {
    const f = setup()
    f.node('note').title = 'Notes'
    const refused = (await claimAs(f, undefined, 'note').catch(e => e)) as {
      code: string
      debugMessage: string
      details: unknown
    }
    expect(refused.code).toBe('node.unsupported_operation')
    expect(refused.debugMessage).toBe('"Notes" is a note, not an agent. Nothing was changed.')
    expect(refused.details).toEqual({
      reason: 'not_an_agent',
      node: { id: 'note', title: 'Notes', kind: 'note' },
      projectId: 'project',
    })
  })
})

describe('note append CAS', () => {
  it('preserves concurrent payloads once each in commit order', async () => {
    const f = setup()
    barrier(f)
    const results = await Promise.all([f.append(' first '), f.append('第二')])
    expect(f.node('note').task).toEqual({ text: ' first \n\n第二' })
    expect(results).toMatchObject([
      { appendedBytes: 7, totalBytes: 7 },
      { appendedBytes: 8, totalBytes: 15 },
    ])
  })
  it('treats absent legacy text as empty and retains whitespace', async () => {
    const f = setup()
    f.node('note').task = {}
    expect(await f.append(' \n')).toMatchObject({ appendedBytes: 2, totalBytes: 2 })
  })
  it.each(['', '界'.repeat(21846)])('rejects empty or oversized UTF-8 input', async text => {
    const f = setup()
    await expect(f.append(text)).rejects.toMatchObject({ code: 'common.invalid_input' })
    expect(f.write).not.toHaveBeenCalled()
  })
  it('checks the result byte limit again after a competing append', async () => {
    const f = setup(),
      write = f.write.getMockImplementation()!
    f.write.mockImplementationOnce(async (s, o) => {
      f.advance(() => {
        f.node('note').task = { text: 'x'.repeat(1024 * 1024 - 2) }
      })
      return write(s, o)
    })
    await expect(f.append('a')).rejects.toMatchObject({ code: 'common.invalid_input' })
    expect(f.write).toHaveBeenCalledTimes(1)
  })
  it('accepts the exact per-append and body limits', async () => {
    const f = setup()
    await f.append('x'.repeat(65536))
    f.node('note').task = { text: 'x'.repeat(1024 * 1024 - 3) }
    expect(await f.append('a')).toMatchObject({ totalBytes: 1024 * 1024 })
  })
  it('rejects wrong kind and project but allows a node-less same-project grant', async () => {
    const f = setup()
    await expect(
      appendNote({ store: f.store, input: { nodeId: 'task', text: 'a' } }),
    ).rejects.toMatchObject({ code: 'common.invalid_input' })
    await expect(
      appendNote({
        store: f.store,
        input: { nodeId: 'note', text: 'a' },
        authority: { projectId: 'other', nodeId: null },
      }),
    ).rejects.toMatchObject({ code: 'common.forbidden' })
    expect(
      await appendNote({
        store: f.store,
        input: { nodeId: 'note', text: 'a' },
        authority: { projectId: 'project', nodeId: null },
      }),
    ).toMatchObject({ totalBytes: 1 })
  })
})

describe('task claim and release: the result tells the whole truth', () => {
  const collaborator = { projectId: 'project', nodeId: 'a', hostsAgent: true }
  const operator = { ...collaborator, anyProject: true }

  it('a claim says the status changes to doing; a release says what it changed to', async () => {
    const f = setup()
    expect(await f.claim()).toMatchObject({ status: { from: 'todo', to: 'doing' } })
    // Claimed again by its holder: nothing changes, and the status says so.
    expect(await f.claim()).toMatchObject({
      changed: false,
      status: { from: 'doing', to: 'doing' },
    })
    expect(await f.release()).toMatchObject({ status: { from: 'doing', to: 'ai_done' } })
  })

  it('a claim for another agent says that agent was not told; a claim for yourself does not', async () => {
    const f = setup()
    const own = await claimTask({
      store: f.store,
      now,
      authority: operator,
      input: { taskNodeId: 'task' },
    })
    expect(own).not.toHaveProperty('notified')
    await f.release()
    const other = await claimTask({
      store: f.store,
      now,
      authority: operator,
      input: { taskNodeId: 'task', agentNodeId: 'b' },
    })
    expect(other).toMatchObject({ notified: false, agent: { id: 'b', title: 'b' } })
    // A person claiming for an agent: the agent is not told either.
    const g = setup()
    expect(await g.claim('b')).toMatchObject({ notified: false, agent: { id: 'b' } })
  })

  it('below Operator, the refusal for an agent outside the tree also states the Space mismatch', async () => {
    const f = setup()
    f.advance(s => {
      const w = s.workspaces[0]
      w.spaces[0].nodeIds = w.spaces[0].nodeIds.filter(id => id !== 'task')
      w.spaces.push({
        ...structuredClone(w.spaces[0]),
        id: 'review',
        name: 'Review',
        nodeIds: ['task'],
      })
      w.nodes.find(n => n.id === 'task')!.title = 'Update deps'
    })
    const refused = (await claimTask({
      store: f.store,
      now,
      authority: collaborator,
      input: { taskNodeId: 'task', agentNodeId: 'b' },
    }).catch(e => e)) as { code: string; details: { message: string; reason: string } }
    expect(refused.code).toBe('common.forbidden')
    expect(refused.details.reason).toBe('agent_identity_mismatch')
    expect(refused.details.message).toMatch(
      / Task "Update deps" is in Space "Review"; agent "b" is in Space "Main", and an agent claims tasks in its own Space\. Nothing was changed\.$/,
    )
    expect(refused.details).not.toHaveProperty('next')
    // Same Space: the refusal is unchanged.
    const g = setup()
    const plain = (await claimTask({
      store: g.store,
      now,
      authority: collaborator,
      input: { taskNodeId: 'task', agentNodeId: 'b' },
    }).catch(e => e)) as { details: { message: string } }
    expect(plain.details.message).not.toMatch(/own Space/)
    expect(f.write).not.toHaveBeenCalled()
  })
})
