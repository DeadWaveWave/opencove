import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import {
  expectDisjointSpaces,
  listNodes,
  listSpaces,
  note,
  rect,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

const space = (
  id: string,
  name: string,
  frame: ReturnType<typeof rect>,
  nodeIds: string[] = [],
) => ({
  id,
  name,
  directoryPath: '/unused',
  nodeIds,
  rect: frame,
})

test('space update --grow is limited only on the side that faces a neighbour', async () => {
  // "Lab" sits beside Main, 12 away (Main ends at x 2000), as automatic placement leaves Spaces.
  await withAgentRequest(
    { extraSpaces: [space('space-lab', 'Lab', rect(2012, 900, 300, 200))] },
    async ({ worker, cli }) => {
      const argv = ['space', 'update', '--space', 'Lab', '--grow', '50']
      const dry = await cli.run([...argv, '--dry-run'])
      expect(dry.status, dry.stderr).toBe(0)
      const limitedBy = [
        {
          side: 'left',
          wanted: 50,
          got: 0,
          by: { kind: 'space', id: 'request-main', name: 'Main', distance: 12 },
        },
      ]
      const expected = {
        grown: { left: 0, top: 50, right: 50, bottom: 50 },
        limitedBy,
        warnings: ['grow_limited'],
      }
      expect(dry.json()).toMatchObject({ changed: true, dryRun: true, ...expected })
      expect(dry.stderr).toContain(
        'Dry run: would grow top 50, right 50, bottom 50; left 0 of 50 (Space "Main" is 12 away). Nothing was changed.',
      )
      const grown = await cli.run(argv)
      expect(grown.status, grown.stderr).toBe(0)
      expect(grown.json()).toMatchObject({
        changed: true,
        ...expected,
        to: { x: 2012, y: 850, width: 350, height: 300 },
      })
      expectDisjointSpaces((await listSpaces(worker)).filter(row => !row.parentSpaceId))

      // Facing Main on the left and free elsewhere once more; a full grow has no warning.
      const full = await cli.run(['space', 'update', '--space', 'Lab', '--grow', '10'])
      expect(full.status, full.stderr).toBe(0)
      expect(full.json().warnings).toEqual(['grow_limited'])
      expect(full.json().grown).toEqual({ left: 0, top: 10, right: 10, bottom: 10 })
    },
  )
})

test('space create --in --move pushes a sibling note aside instead of covering it', async () => {
  // The lab sequence: "Research" holds "Questions" and, 38 to its right, "Ideas".
  const questions = note('note-questions', 'Questions', 82, 1500)
  const ideas = note('note-ideas', 'Ideas', 420, 1500)
  await withAgentRequest(
    {
      nodes: [questions, ideas],
      extraSpaces: [
        space('space-research', 'Research', rect(0, 1400, 900, 600), [questions.id, ideas.id]),
      ],
    },
    async ({ worker, cli }) => {
      const argv = ['space', 'create', '--name', 'Later', '--in', 'Research', '--move', 'Questions']
      const dry = await cli.run([...argv, '--dry-run'])
      expect(dry.status, dry.stderr).toBe(0)
      const created = await cli.run(argv)
      expect(created.status, created.stderr).toBe(0)
      const value = created.json()
      expect(value).toMatchObject({ movedNodeIds: [questions.id], parentSpaceId: 'space-research' })
      expect(value.pushed).toEqual([
        {
          id: ideas.id,
          kind: 'node',
          title: 'Ideas',
          from: { x: 420, y: 1500 },
          to: { x: value.rect.x + value.rect.width + 24, y: 1500 },
        },
      ])
      // Dry-run truth: the same rectangle, pushed and grown rows as the real run.
      const { id: _id, ...real } = value
      expect(dry.json()).toEqual({ ...real, dryRun: true, warnings: [] })

      const nodes = await listNodes(worker)
      const child = (await listSpaces(worker)).find(row => row.id === value.id)!
      expect(child.nodeIds).toEqual([questions.id])
      for (const node of nodes.filter(row => !child.nodeIds.includes(row.id))) {
        expect(rectsOverlap(child.rect!, node.frame), node.title).toBe(false)
      }
      const research = (await listSpaces(worker)).find(row => row.id === 'space-research')!
      expect(research.nodeIds).toEqual([ideas.id])
      const pushedIdeas = nodes.find(row => row.id === ideas.id)!
      expect(pushedIdeas.frame.x + pushedIdeas.frame.width).toBeLessThanOrEqual(
        research.rect!.x + research.rect!.width,
      )
      expectDisjointSpaces((await listSpaces(worker)).filter(row => !row.parentSpaceId))
    },
  )
})

test('space update --grow on a child names the parent that grows along (review W2)', async () => {
  await withAgentRequest(
    { extraSpaces: [space('space-research', 'Research', rect(0, 1400, 900, 600))] },
    async ({ worker, cli }) => {
      const created = await cli.run(['space', 'create', '--name', 'Kid', '--in', 'Research'])
      expect(created.status, created.stderr).toBe(0)
      const argv = ['space', 'update', '--space', 'Kid', '--grow', '300']
      const dry = await cli.run([...argv, '--dry-run'])
      expect(dry.status, dry.stderr).toBe(0)
      const grown = await cli.run(argv)
      expect(grown.status, grown.stderr).toBe(0)
      const research = (await listSpaces(worker)).find(row => row.id === 'space-research')!
      const row = {
        id: 'space-research',
        name: 'Research',
        from: { x: 0, y: 1400, width: 900, height: 600 },
        to: research.rect,
      }
      expect(grown.json().ancestorsGrown).toEqual([row])
      expect(dry.json().ancestorsGrown).toEqual([row])
      expect(grown.stderr).toContain('Space "Research" grew along.')
      expect(dry.stderr).toContain('Space "Research" would grow along.')
      expectDisjointSpaces((await listSpaces(worker)).filter(item => !item.parentSpaceId))
    },
  )
})
