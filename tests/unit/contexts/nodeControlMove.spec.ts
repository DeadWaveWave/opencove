// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { membershipViolations, moveFixture, newOverlaps, note } from './nodeControlMove.helpers'

const frameOf = (node: { position: { x: number; y: number }; width: number; height: number }) => ({
  ...node.position,
  width: node.width,
  height: node.height,
})

describe('node.move', () => {
  it('moves a node into another Space in one write without growing the source', async () => {
    const f = moveFixture(),
      before = structuredClone(f.workspace())
    const result = await f.move({ to: { kind: 'space', spaceId: 'other' } })
    const w = f.workspace()
    expect(result).toMatchObject({
      changed: true,
      dryRun: false,
      revision: 2,
      projectId: 'project',
      spaceId: 'other',
      nodes: [{ id: 'n1', fromSpaceId: 'space', spaceId: 'other', changed: true }],
      pushed: [],
      warnings: [],
    })
    expect(Object.keys(result)).toEqual([
      'changed',
      'dryRun',
      'revision',
      'projectId',
      'spaceId',
      'nodes',
      'spaces',
      'pushed',
      'warnings',
    ])
    expect(w.spaces.map(space => space.nodeIds)).toEqual([[], ['n2', 'n1'], []])
    expect(w.spaces[0].rect).toEqual(before.spaces[0].rect)
    const moved = w.nodes.find(node => node.id === 'n1')!
    expect(isRectInsideRect(frameOf(moved), w.spaces[1].rect!)).toBe(true)
    // Not dropped inside the child Space either.
    expect(rectsOverlap(frameOf(moved), w.spaces[2].rect!)).toBe(false)
    expect(rectsOverlap(w.spaces[0].rect!, w.spaces[1].rect!)).toBe(false)
    expect(f.writeAppState).toHaveBeenCalledTimes(1)
    expect(membershipViolations(w)).toEqual([])
  })

  it('moves to the root canvas beside the old Space and outside every Space', async () => {
    const f = moveFixture()
    const result = await f.move({ to: { kind: 'root' } })
    const w = f.workspace()
    const moved = w.nodes.find(node => node.id === 'n1')!
    expect(result.spaceId).toBeNull()
    expect(w.spaces[0].nodeIds).toEqual([])
    for (const space of w.spaces) {
      expect(rectsOverlap(frameOf(moved), space.rect!)).toBe(false)
    }
    expect(moved.position.x).toBeGreaterThanOrEqual(1000)
  })

  it('succeeds without writing when the node is already in the destination', async () => {
    const f = moveFixture(),
      before = structuredClone(f.state())
    const result = await f.move({ to: { kind: 'space', spaceId: 'space' } })
    expect(result).toMatchObject({ changed: false, revision: 1, nodes: [{ changed: false }] })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
  })

  it('reports a dry run without writing', async () => {
    const f = moveFixture(),
      before = structuredClone(f.state())
    const result = await f.move({ to: { kind: 'space', spaceId: 'other' }, dryRun: true })
    expect(result).toMatchObject({ changed: true, dryRun: true, revision: 1, spaceId: 'other' })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
  })

  it('places at exact coordinates inside the destination', async () => {
    const f = moveFixture()
    const result = await f.move({
      to: { kind: 'space', spaceId: 'other' },
      placement: { kind: 'at', x: 1900, y: 450 },
    })
    expect(result.nodes[0].frame).toEqual({ x: 1900, y: 450, width: 300, height: 200 })
    expect(f.workspace().spaces[1].rect).toEqual({ x: 1400, y: 0, width: 1000, height: 800 })
  })

  it.each([
    [
      'outside the destination',
      { kind: 'space', spaceId: 'other' },
      3000,
      3000,
      'outside_destination',
    ],
    ['inside a child Space', { kind: 'space', spaceId: 'other' }, 1500, 60, 'inside_other_space'],
    ['inside a Space for root', { kind: 'root' }, 1500, 500, 'inside_other_space'],
  ] as const)(
    'refuses coordinates %s, with or without allow-overlap',
    async (_name, to, x, y, reason) => {
      const f = moveFixture(),
        before = structuredClone(f.state())
      await expect(
        f.move({ to, placement: { kind: 'at', x, y }, allowOverlap: true }),
      ).rejects.toMatchObject({ code: 'common.invalid_input', details: { reason } })
      await expect(f.move({ to, placement: { kind: 'at', x, y } })).rejects.toMatchObject({
        code: 'common.invalid_input',
        details: {
          reason,
          next: expect.arrayContaining([expect.stringContaining('opencove node move --node n1')]),
        },
      })
      expect(f.writeAppState).not.toHaveBeenCalled()
      expect(f.state()).toEqual(before)
    },
  )

  it('keeps relative offsets of a group placed near a reference in its container', async () => {
    const f = moveFixture()
    f.workspace().nodes.push(note('n3', 500, 400))
    f.workspace().spaces[0].nodeIds.push('n3')
    const result = await f.move({
      nodeIds: ['n1', 'n3'],
      placement: { kind: 'near', nodeId: 'n2' },
    })
    expect(result.spaceId).toBe('other')
    const [a, b] = result.nodes
    expect(b.frame.x - a.frame.x).toBe(400)
    expect(b.frame.y - a.frame.y).toBe(300)
    expect(f.workspace().spaces[1].nodeIds).toEqual(['n2', 'n1', 'n3'])
    expect(membershipViolations(f.workspace())).toEqual([])
  })

  it('refuses a near reference outside the requested destination', async () => {
    const f = moveFixture()
    await expect(
      f.move({ to: { kind: 'root' }, placement: { kind: 'near', nodeId: 'n2' } }),
    ).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'reference_outside_destination' },
    })
  })

  it('refuses a cross-project move and a missing Space', async () => {
    const f = moveFixture()
    f.state().workspaces.push({
      ...structuredClone(f.workspace()),
      id: 'project-2',
      nodes: [],
      spaces: [{ ...f.workspace().spaces[0], id: 'far', nodeIds: [] }],
    })
    await expect(f.move({ to: { kind: 'space', spaceId: 'far' } })).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'cross_project' },
    })
    await expect(f.move({ to: { kind: 'space', spaceId: 'missing' } })).rejects.toMatchObject({
      code: 'space.not_found',
    })
    await expect(f.move({ nodeIds: ['missing'], to: { kind: 'root' } })).rejects.toMatchObject({
      code: 'node.not_found',
    })
  })

  it('refuses a task with an active agent, as the canvas does', async () => {
    const f = moveFixture()
    const task = f.workspace().nodes[0]
    task.kind = 'task'
    task.task = { requirement: 'Review', status: 'doing' }
    await expect(f.move({ to: { kind: 'space', spaceId: 'other' } })).rejects.toMatchObject({
      code: 'node.unsupported_operation',
    })
  })

  it('updates the directory expectation of an agent without touching its session', async () => {
    const f = moveFixture()
    const agent = f.workspace().nodes[0]
    agent.kind = 'agent'
    agent.sessionId = 'session-1'
    agent.agent = { executionDirectory: '/repo', expectedDirectory: '/repo' }
    await f.move({ to: { kind: 'space', spaceId: 'other' } })
    const moved = f.workspace().nodes[0]
    expect(moved.sessionId).toBe('session-1')
    expect(moved.agent).toEqual({ executionDirectory: '/repo', expectedDirectory: '/repo/review' })
    expect(f.runtime.killSession).not.toHaveBeenCalled()
  })

  // #981: a project without a local folder has an allocated metadata directory as its path. The
  // windows on its root canvas run in its default location.
  describe('to the root canvas of a project without a local folder', () => {
    async function moveToRoot(
      mounts: { rootPath: string }[],
      window: Record<string, unknown> = { executionDirectory: '/srv/work' },
    ): Promise<{ executionDirectory?: string | null; expectedDirectory?: string | null }> {
      const f = moveFixture()
      f.workspace().path = '/data/opencove/projects/project'
      Object.assign(f.workspace().nodes[0], { kind: 'terminal' }, window)
      f.listMounts.mockResolvedValue(mounts)
      await f.move({ to: { kind: 'root' } })
      expect(f.workspace().spaces[0].nodeIds).toEqual([])
      const { executionDirectory, expectedDirectory, agent } = f.workspace().nodes[0]
      return agent ?? { executionDirectory, expectedDirectory }
    }

    it('expects a terminal and an agent in the default location', async () => {
      const recorded = { executionDirectory: '/srv/work', expectedDirectory: '/srv/work/review' }
      const mounts = [{ rootPath: '/srv/work' }, { rootPath: '/srv/other' }]
      const expected = { executionDirectory: '/srv/work', expectedDirectory: '/srv/work' }
      expect(await moveToRoot(mounts, recorded)).toEqual(expected)
      expect(await moveToRoot(mounts, { kind: 'agent', agent: recorded })).toEqual(expected)
      expect(await moveToRoot(mounts, { executionDirectory: null })).toEqual(expected)
    })

    it('records nothing when the project has no location', async () => {
      const recorded = { executionDirectory: '/srv/work', expectedDirectory: '/srv/work/review' }
      expect(await moveToRoot([], recorded)).toEqual(recorded)
      expect(await moveToRoot([], { kind: 'agent', agent: recorded })).toEqual(recorded)
      expect((await moveToRoot([], { executionDirectory: null })).executionDirectory).toBeNull()
    })
  })

  // The default location decides on the root canvas, also when it is not the project's own folder.
  describe('in a project with a local folder', () => {
    it.each([
      { name: 'its default location', mounts: [{ rootPath: '/srv/work' }, { rootPath: '/repo' }] },
      { name: 'its own folder without a location', mounts: [] },
    ])('expects a window on the root canvas in $name', async ({ mounts }) => {
      const f = moveFixture()
      Object.assign(f.workspace().nodes[0], { kind: 'terminal', executionDirectory: '/repo/api' })
      f.listMounts.mockResolvedValue(mounts)
      await f.move({ to: { kind: 'root' } })
      expect(f.workspace().nodes[0]).toMatchObject({
        executionDirectory: '/repo/api',
        expectedDirectory: mounts[0]?.rootPath ?? '/repo',
      })
    })

    // Such a terminal is older than the default location: it started in the project's folder.
    it('records the own folder for a terminal that recorded none', async () => {
      const f = moveFixture()
      Object.assign(f.workspace().nodes[0], { kind: 'terminal', executionDirectory: null })
      f.listMounts.mockResolvedValue([{ rootPath: '/srv/work' }, { rootPath: '/repo' }])
      await f.move({ to: { kind: 'space', spaceId: 'other' } })
      expect(f.workspace().nodes[0]).toMatchObject({
        executionDirectory: '/repo',
        expectedDirectory: '/repo/review',
      })
    })
  })

  it('refuses explicit coordinates whose growth would overlap a sibling unless allowed', async () => {
    const f = moveFixture()
    // Inside "space", but within the padding of its right edge: growth reaches "other".
    const input = {
      to: { kind: 'space' as const, spaceId: 'space' },
      placement: { kind: 'at' as const, x: 700, y: 100 },
    }
    f.workspace().spaces[1].rect = { x: 1010, y: 0, width: 1000, height: 800 }
    f.workspace().spaces[2].rect = { x: 1450, y: 50, width: 400, height: 300 }
    await expect(f.move(input)).rejects.toMatchObject({
      code: 'layout.would_overlap',
      details: { overlaps: [{ spaceId: 'other', otherSpaceId: 'space' }] },
    })
    const allowed = await f.move({ ...input, allowOverlap: true })
    expect(allowed.warnings).toEqual(['space_overlap'])
  })

  it('replays the plan after a revision conflict', async () => {
    const f = moveFixture(),
      write = f.writeAppState.getMockImplementation()!
    f.writeAppState.mockImplementationOnce(async (next, options) => {
      f.advance(state => {
        state.workspaces[0].nodes.push(note('late', 1500, 100))
        state.workspaces[0].spaces[1].nodeIds.push('late')
      })
      return write(next, options)
    })
    const result = await f.move({ to: { kind: 'space', spaceId: 'other' } })
    expect(result.revision).toBe(3)
    expect(f.workspace().spaces[1].nodeIds).toEqual(['n2', 'late', 'n1'])
    expect(f.writeAppState).toHaveBeenCalledTimes(2)
  })
})

describe('layout guard on node.update and node.create', () => {
  it('refuses coordinates inside another Space instead of growing over it', async () => {
    const f = moveFixture(),
      before = structuredClone(f.state())
    // Membership is the answer even though the growth would also overlap the sibling Space: the
    // caller is never sent to --allow-overlap for a write that would still be refused with it.
    await expect(f.update({ frame: { x: 1500, y: 400 } })).rejects.toMatchObject({
      code: 'common.invalid_input',
      details: {
        reason: 'inside_other_space',
        spaceId: 'other',
        next: expect.arrayContaining(['opencove node move --node n1 --to other']),
      },
    })
    expect(f.writeAppState).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
    // --allow-overlap is for sibling Spaces only: the node would still sit inside "other".
    await expect(
      f.update({ frame: { x: 1500, y: 400 }, allowOverlap: true }),
    ).rejects.toMatchObject({ details: { reason: 'inside_other_space', spaceId: 'other' } })
    expect(f.state()).toEqual(before)
  })

  it('offers --allow-overlap in next only when it would make the write pass', async () => {
    const f = moveFixture()
    const error = await f.update({ frame: { x: 1500, y: 400 } }).catch(caught => caught)
    expect(error.details.next.some((command: string) => command.includes('--allow-overlap'))).toBe(
      false,
    )
  })

  it('keeps the existing update result shape when nothing overlaps', async () => {
    const f = moveFixture()
    const result = await f.update({ frame: { x: 200, y: 200 } })
    expect(Object.keys(result)).toEqual(['changed', 'revision', 'node', 'previous'])
  })

  it('refuses an explicit create frame before launching a runtime', async () => {
    const f = moveFixture(),
      before = structuredClone(f.state())
    await expect(
      f.run({
        kind: 'terminal',
        near: undefined,
        space: { kind: 'spaceId', spaceId: 'space' },
        frame: { x: 5000, y: 5000 },
      }),
    ).rejects.toMatchObject({ code: 'layout.would_overlap' })
    expect(f.runtime.spawnTerminal).not.toHaveBeenCalled()
    expect(f.state()).toEqual(before)
    expect(newOverlaps(before.workspaces[0], f.workspace())).toEqual([])
  })
})

describe('node move reports the Spaces it grew', () => {
  it('lists the same grown Spaces in a dry run and in the real move, then none', async () => {
    const f = moveFixture()
    const child = f.workspace().spaces.find(space => space.id === 'child')!
    child.rect = { x: 1450, y: 50, width: 200, height: 150 }
    const input = { to: { kind: 'space' as const, spaceId: 'child' }, allowOverlap: true }
    const dry = await f.move({ ...input, dryRun: true })
    expect(dry).toMatchObject({ changed: true, dryRun: true, revision: 1 })
    expect(dry.spaces).toContainEqual({
      id: 'child',
      name: 'Nested',
      from: { x: 1450, y: 50, width: 200, height: 150 },
      to: expect.objectContaining({ width: expect.any(Number) }),
    })
    const real = await f.move(input)
    expect(real).toMatchObject({ changed: true, dryRun: false, spaces: dry.spaces })
    expect(real.nodes).toEqual(dry.nodes)
    const again = await f.move(input)
    expect(again).toMatchObject({ changed: false, revision: real.revision, spaces: [] })
  })
})
