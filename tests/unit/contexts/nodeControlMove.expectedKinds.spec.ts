// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { moveFixture } from './nodeControlMove.helpers'

describe('node.move with expectedKinds', () => {
  it('moves when every target is of an expected kind', async () => {
    const f = moveFixture()
    const result = await f.move({
      nodeIds: ['n1', 'r1'],
      to: { kind: 'space', spaceId: 'other' },
      expectedKinds: ['note', 'task'],
    })
    expect(result.changed).toBe(true)
    expect(f.workspace().spaces[1].nodeIds).toEqual(['n2', 'n1', 'r1'])
  })

  it('refuses the whole move when one target is of another kind', async () => {
    const f = moveFixture()
    // The caller saw a note; by the time the move runs, another writer converted it.
    f.workspace().nodes[2].kind = 'task'
    const before = structuredClone(f.state())
    await expect(
      f.move({
        nodeIds: ['n1', 'r1'],
        to: { kind: 'space', spaceId: 'other' },
        expectedKinds: ['note'],
      }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      debugMessage: 'Node "r1" is a task, not a note. Nothing was changed.',
      details: { reason: 'unexpected_kind', nodeId: 'r1', kind: 'task', expectedKinds: ['note'] },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
  })

  it('refuses a dry run the same way', async () => {
    const f = moveFixture()
    await expect(
      f.move({ to: { kind: 'space', spaceId: 'other' }, expectedKinds: ['task'], dryRun: true }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind', nodeId: 'n1', kind: 'note' },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('previews a matching move without writing', async () => {
    const f = moveFixture()
    const result = await f.move({
      to: { kind: 'space', spaceId: 'other' },
      expectedKinds: ['note'],
      dryRun: true,
    })
    expect(result).toMatchObject({ changed: true, dryRun: true })
    expect(f.writeAppState).not.toHaveBeenCalled()
  })

  it('re-checks the kind when the plan is replayed after a revision conflict', async () => {
    const f = moveFixture(),
      write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      f.advance(state => {
        state.workspaces[0].nodes[0].kind = 'task'
      })
      return write(next, options)
    })
    await expect(
      f.move({ to: { kind: 'space', spaceId: 'other' }, expectedKinds: ['note'] }),
    ).rejects.toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind', nodeId: 'n1', kind: 'task' },
    })
    expect(f.workspace().spaces[0].nodeIds).toEqual(['n1'])
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
  })
})
