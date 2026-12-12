import { expect, test } from '@playwright/test'
import { listNodes, listSpaces, rect, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

// Security H1: numbers far outside the canvas froze the Worker. They are refused before any
// planner runs, and the Worker still answers afterwards.
test('a grow of 1e308 and a note at x=2e16 are refused with exit 2; the Worker still answers', async () => {
  await withAgentRequest(
    {
      extraSpaces: [
        {
          id: 'space-lab',
          name: 'Lab',
          directoryPath: '/unused',
          nodeIds: [],
          rect: rect(2012, 900, 300, 200),
        },
      ],
    },
    async ({ worker, cli }) => {
      const grow = await cli.run([
        'space',
        'update',
        '--space',
        'Lab',
        '--grow',
        '1e308',
        '--dry-run',
      ])
      expect(grow.status, grow.stderr).toBe(2)
      expect(grow.stderr).toContain('grow')

      const far = await cli.run([
        'api',
        'call',
        'node.create',
        '--input',
        JSON.stringify({
          kind: 'note',
          frame: { x: 2e16, y: 0, width: 300, height: 200 },
          data: { text: 'x' },
        }),
      ])
      expect(far.status, far.stderr).toBe(2)
      expect(far.stderr).toContain('frame.x')

      // Review 9, finding 1: `note.create` straight to the Worker with the review's input.
      const noteError = await worker
        .invoke('note.create', { spaceId: 'space-lab', x: 2e16, width: 1e300 })
        .then(
          () => null,
          (error: Error) => error.message,
        )
      expect(noteError).toContain('common.invalid_input')
      expect(noteError).toContain('x:')
      expect((await listNodes(worker)).some(node => Math.abs(node.frame.x) > 1e7)).toBe(false)

      // Nothing was changed, and the Worker answers the next call at once.
      const lab = (await listSpaces(worker)).find(row => row.name === 'Lab')!
      expect(lab.rect).toEqual(rect(2012, 900, 300, 200))
      const after = await cli.run([
        'space',
        'update',
        '--space',
        'Lab',
        '--grow',
        '10',
        '--dry-run',
      ])
      expect(after.status, after.stderr).toBe(0)
    },
  )
})
