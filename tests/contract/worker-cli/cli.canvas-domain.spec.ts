import { expect, test } from '@playwright/test'
import { listNodes, listSpaces, note, rect, withAgentRequest } from './agent-requests.helpers'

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

// State already outside the domain is never added to by note.create, an
// arrange or a create without coordinates; each refusal says what is true.
test('note.create, canvas arrange and node create keep frames inside the canvas domain', async () => {
  await withAgentRequest(
    {
      nodes: [note('far-note', 'Far note', 100, -10_001_900)],
      extraSpaces: [
        {
          id: 'space-far',
          name: 'Far',
          directoryPath: '/unused',
          nodeIds: ['far-note'],
          rect: rect(0, -10_002_000, 1000, 800),
        },
      ],
    },
    async ({ worker, cli }) => {
      const noteError = await worker
        .invoke('note.create', { spaceId: 'space-far', x: 1e7, y: -1e7, width: 1e6, height: -1e6 })
        .then(
          () => null,
          (error: Error) => error.message,
        )
      expect(noteError).toContain('common.invalid_input')
      const before = { spaces: await listSpaces(worker), nodes: await listNodes(worker) }
      expect(before.nodes.some(node => node.frame.height <= 0)).toBe(false)

      for (const argv of [
        ['canvas', 'arrange', '--dry-run'],
        ['canvas', 'arrange'],
      ]) {
        const arranged = await cli.run(argv)
        expect(arranged.status, arranged.stderr).toBe(2)
        expect(arranged.stderr).toContain('outside_canvas_domain')
      }

      const created = await cli.run(['node', 'create', 'note', '--space', 'Far'])
      expect(created.status, created.stderr).toBe(2)
      expect(created.stderr).toContain('outside_canvas_domain')
      expect(created.stderr).toContain('Far\\\" already reaches beyond it')
      expect(created.stderr).not.toContain('These coordinates')

      expect({ spaces: await listSpaces(worker), nodes: await listNodes(worker) }).toEqual(before)
    },
  )
})
