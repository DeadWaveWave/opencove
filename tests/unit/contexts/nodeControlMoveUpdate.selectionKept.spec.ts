// @vitest-environment node
/**
 * A move or an update changes its targets only while they still match what the caller selected
 * them by (Space, state, title), checked inside the plan on the snapshot it writes on, so a
 * compare-and-set replay checks again. A target that no longer matches refuses the whole request.
 */
import { describe, expect, it } from 'vitest'
import type { NodeControlNode } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import { moveFixture, note } from './nodeControlMove.helpers'

type Fixture = ReturnType<typeof moveFixture>

/** Another client moves a node into a Space (null: onto the root canvas). */
function moveTo(f: Fixture, nodeId: string, spaceId: string | null) {
  for (const space of f.workspace().spaces) {
    space.nodeIds = space.nodeIds.filter(id => id !== nodeId)
    if (space.id === spaceId) {
      space.nodeIds.push(nodeId)
    }
  }
}

const nodeOf = (f: Fixture, id: string) => f.workspace().nodes.find(item => item.id === id)!

function addTask(f: Fixture, id: string, status: string) {
  f.workspace().nodes.push({
    ...note(id, 300, 300),
    kind: 'task',
    title: 'Fix login',
    task: { requirement: 'Fix login', status },
  } as NodeControlNode)
  f.workspace().spaces[0].nodeIds.push(id)
}

function addTerminal(f: Fixture, id: string, status: 'running' | 'exited') {
  f.workspace().nodes.push({
    ...note(id, 300, 500),
    kind: 'terminal',
    title: 'Tests',
    sessionId: `pty-${id}`,
    task: null,
  } as NodeControlNode)
  f.workspace().spaces[0].nodeIds.push(id)
  f.store.observeTerminalRun = () => ({
    session: { status, exitCode: status === 'exited' ? 0 : null },
    command: null,
  })
}

describe('node.move with what the caller selected by', () => {
  it('moves targets that are still in the selected Space', async () => {
    const f = moveFixture()
    const result = await f.move({
      to: { kind: 'space', spaceId: 'other' },
      expectedKinds: ['note'],
      expectedSpaceIds: ['space'],
      expectedTitles: ['concurrent NOTE'],
    })
    expect(result.changed).toBe(true)
    expect(f.workspace().spaces[1].nodeIds).toContain('n1')
  })

  it('refuses the whole move when a target left the selected Space', async () => {
    const f = moveFixture()
    moveTo(f, 'n1', 'child')
    const before = structuredClone(f.state())
    await expect(
      f.move({
        nodeIds: ['n1', 'r1'],
        to: { kind: 'root' },
        expectedSpaceIds: ['space', null],
      }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Note "Concurrent note" is in another Space now. Nothing was changed.',
      details: {
        reason: 'unexpected_space',
        nodeId: 'n1',
        kind: 'note',
        spaceId: 'child',
        expectedSpaceIds: ['space', null],
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
  })

  it('refuses a task whose state changed', async () => {
    const f = moveFixture()
    addTask(f, 't1', 'todo')
    await expect(
      f.move({
        nodeIds: ['t1'],
        to: { kind: 'space', spaceId: 'other' },
        expectedKinds: ['task'],
        expectedState: 'done',
      }),
    ).rejects.toMatchObject({
      debugMessage: 'Task "Fix login" is todo now, not done. Nothing was changed.',
      details: { reason: 'unexpected_state', nodeId: 't1', state: 'todo', expectedState: 'done' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('reads a terminal state from the run the Worker observes', async () => {
    const f = moveFixture()
    addTerminal(f, 'term', 'running')
    await expect(
      f.move({ nodeIds: ['term'], to: { kind: 'root' }, expectedState: 'exited' }),
    ).rejects.toMatchObject({
      debugMessage: 'Terminal "Tests" is running now, not exited. Nothing was changed.',
      details: { reason: 'unexpected_state', state: 'running', expectedState: 'exited' },
    })
    const moved = await f.move({
      nodeIds: ['term'],
      to: { kind: 'root' },
      expectedState: 'running',
    })
    expect(moved.changed).toBe(true)
  })

  it('refuses a dry run the same way', async () => {
    const f = moveFixture()
    nodeOf(f, 'n1').title = 'Final'
    await expect(
      f.move({
        to: { kind: 'space', spaceId: 'other' },
        expectedTitles: ['Concurrent note'],
        dryRun: true,
      }),
    ).rejects.toMatchObject({
      debugMessage: 'Note "Concurrent note" is titled "Final" now. Nothing was changed.',
      details: { reason: 'unexpected_title', title: 'Final', expectedTitles: ['Concurrent note'] },
    })
  })

  it('checks again when the plan is replayed after a revision conflict', async () => {
    const f = moveFixture(),
      write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      // Another client moves n1 between the plan and the write: the replay must see it.
      f.advance(state => {
        const [main, other] = state.workspaces[0].spaces
        main.nodeIds = []
        other.nodeIds = [...other.nodeIds, 'n1']
      })
      return write(next, options)
    })
    await expect(
      f.move({ to: { kind: 'root' }, expectedSpaceIds: ['space'] }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_space', nodeId: 'n1', spaceId: 'other' },
    })
    expect(f.workspace().spaces[1].nodeIds).toContain('n1')
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
  })
})

describe('node.update with what the caller selected by', () => {
  it('updates a target that still matches', async () => {
    const f = moveFixture()
    const result = await f.update({
      labelColorOverride: 'green',
      expectedKinds: ['note'],
      expectedSpaceIds: ['space'],
      expectedTitles: ['Concurrent note'],
    })
    expect(result.changed).toBe(true)
    expect(nodeOf(f, 'n1').labelColorOverride).toBe('green')
  })

  it('refuses a target that left the selected Space and writes nothing', async () => {
    const f = moveFixture()
    moveTo(f, 'n1', null)
    await expect(
      f.update({ labelColorOverride: 'green', expectedSpaceIds: ['space'] }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Note "Concurrent note" is on the root canvas now. Nothing was changed.',
      details: { reason: 'unexpected_space', nodeId: 'n1', spaceId: null },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(nodeOf(f, 'n1').labelColorOverride).toBeNull()
  })

  it('refuses a node of another kind before the kind field is compared', async () => {
    const f = moveFixture()
    addTask(f, 't1', 'done')
    await expect(
      f.update({ nodeId: 't1', kind: 'note', expectedKinds: ['note'], labelColorOverride: 'red' }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind', nodeId: 't1', kind: 'task' },
    })
  })

  it('refuses a task whose state changed', async () => {
    const f = moveFixture()
    addTask(f, 't1', 'todo')
    await expect(
      f.update({
        nodeId: 't1',
        kind: 'task',
        labelColorOverride: 'red',
        expectedState: 'done',
      }),
    ).rejects.toMatchObject({
      details: { reason: 'unexpected_state', state: 'todo', expectedState: 'done' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('refuses a terminal whose run ended since it was selected as running', async () => {
    const f = moveFixture()
    addTerminal(f, 'term', 'exited')
    await expect(
      f.update({
        nodeId: 'term',
        kind: 'terminal',
        labelColorOverride: 'red',
        expectedState: 'running',
      }),
    ).rejects.toMatchObject({
      debugMessage: 'Terminal "Tests" is exited now, not running. Nothing was changed.',
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })
})
