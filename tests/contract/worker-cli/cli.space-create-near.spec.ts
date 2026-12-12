import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import {
  expectAdjacent,
  expectDisjointSpaces,
  listSpaces,
  note,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

type Frame = { x: number; y: number; width: number; height: number }
type SpaceRow = { id: string; name: string; rect: Frame | null; parentSpaceId?: string | null }

test('space create --near puts the new Space beside the anchor with the moved note inside', async () => {
  const loose = note('note-loose', 'Progress', 0, 1600)
  await withAgentRequest({ nodes: [loose] }, async ({ worker, cli }) => {
    for (const argv of [
      ['space', 'create', '--name', 'Alpha'],
      ['space', 'create', '--name', 'Beta', '--near', 'Alpha'],
    ]) {
      const created = await cli.run(argv)
      expect(created.status, created.stderr).toBe(0)
    }
    const argv = ['space', 'create', '--name', 'Gamma', '--near', 'Alpha', '--move', 'Progress']
    const dry = await cli.run([...argv, '--dry-run'])
    expect(dry.status, dry.stderr).toBe(0)
    const result = await cli.run(argv)
    expect(result.status, result.stderr).toBe(0)
    const value = result.json()
    expect(value.placement).toMatchObject({ near: { kind: 'space', name: 'Alpha' } })
    // With --move the side is always beside the anchor (room is made by pushing), never `nearest`.
    expect(['right', 'below', 'left', 'above']).toContain(value.placement.side)
    expect(value).toMatchObject({ movedNodeIds: ['note-loose'], wrappedNodeIds: [] })
    // Dry-run truth: the same placement and pushed as the real run on the same state.
    expect(dry.json()).toMatchObject({
      dryRun: true,
      placement: value.placement,
      pushed: value.pushed,
    })

    const listed = await cli.run(['space', 'list', '--project', 'request-project'])
    expect(listed.status, listed.stderr).toBe(0)
    const spaces = (listed.json() as { spaces: SpaceRow[] }).spaces
    const byName = (name: string) => spaces.find(space => space.name === name)!
    const gamma = byName('Gamma')
    expectAdjacent(gamma.rect!, byName('Alpha').rect!, 24)
    expectDisjointSpaces(spaces.filter(space => !space.parentSpaceId))

    const got = await cli.run(['node', 'get', '--node', 'note-loose'])
    expect(got.status, got.stderr).toBe(0)
    const { node } = got.json() as { node: { spaceId: string | null; frame: Frame } }
    expect(node.spaceId).toBe(gamma.id)
    expect(rectsOverlap(node.frame, gamma.rect!)).toBe(true)
    expect(node.frame.x).toBeGreaterThanOrEqual(gamma.rect!.x)
    expect(node.frame.y).toBeGreaterThanOrEqual(gamma.rect!.y)
    expect(node.frame.x + node.frame.width).toBeLessThanOrEqual(gamma.rect!.x + gamma.rect!.width)
    expect(node.frame.y + node.frame.height).toBeLessThanOrEqual(gamma.rect!.y + gamma.rect!.height)
    // Nothing on the canvas overlaps another top-level Space after the command.
    expectDisjointSpaces(await listSpaces(worker))
  })
})

test('space create --near refuses an anchor inside a Space and changes nothing', async () => {
  const inner = note('note-inner', 'Checklist', 2440, 40)
  await withAgentRequest(
    { nodes: [inner], reviewNodeIds: ['note-inner'] },
    async ({ worker, cli }) => {
      const before = await listSpaces(worker)
      const refused = await cli.run(['space', 'create', '--name', 'Gamma', '--near', 'Checklist'])
      expect(refused.status).toBe(2)
      expect(refused.stdout).toBe('')
      expect(refused.error()).toMatchObject({
        code: 'common.invalid_input',
        message: expect.stringContaining('Nothing was changed.'),
        next: ['opencove space create --name Gamma'],
      })
      expect(await listSpaces(worker)).toEqual(before)
    },
  )
})
