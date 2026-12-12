import { expect, test } from '@playwright/test'
import { isRectInsideRect } from '../../../src/contexts/space/application/spaceContainment'
import {
  MAIN,
  REVIEW,
  expectDisjointSpaces,
  listNodes,
  listSpaces,
  nodeByTitle,
  note,
  rect,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Where did I write about the token leak?" finds the note by its text in one command', async () => {
  const progress = note('note-progress', 'Progress', 2420, 40, 'Found a token leak in the logs')
  const scratch = note('note-scratch', 'Scratch', 800, 100, 'Nothing relevant')
  await withAgentRequest(
    { nodes: [progress, scratch], reviewNodeIds: [progress.id], mainNodeIds: [scratch.id] },
    async ({ cli }) => {
      const found = await cli.run(['search', 'TOKEN LEAK'])
      expect(found.status, found.stderr).toBe(0)
      expect(found.json()).toMatchObject({
        query: 'TOKEN LEAK',
        scope: { space: null },
        fullMatches: 1,
        total: 1,
        truncated: false,
        matches: [
          {
            type: 'node',
            id: progress.id,
            kind: 'note',
            title: 'Progress',
            spaceId: REVIEW,
            spaceName: 'Review',
            field: 'text',
            snippet: 'Found a token leak in the logs',
          },
        ],
      })

      const spaces = await cli.run(['search', 'main', '--kind', 'space'])
      expect(spaces.status, spaces.stderr).toBe(0)
      expect(spaces.json().matches).toEqual([
        expect.objectContaining({ type: 'space', id: MAIN, field: 'name' }),
      ])

      const none = await cli.run(['search', 'leak', '--space', 'Main'])
      expect(none.status, none.stderr).toBe(0)
      expect(none.json()).toMatchObject({
        matches: [],
        total: 0,
        scope: { space: { id: MAIN, name: 'Main' } },
      })
    },
  )
})

test('"Turn my Idea note into a task" converts it in place in one command', async () => {
  const idea = note('note-idea', 'Idea', 2420, 40, '  Check the token refresh\nbefore release ')
  await withAgentRequest({ nodes: [idea], reviewNodeIds: [idea.id] }, async ({ worker, cli }) => {
    const preview = await cli.run([
      'node',
      'convert',
      '--node',
      'Idea',
      '--kind',
      'task',
      '--dry-run',
    ])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ changed: true, dryRun: true, node: { kind: 'task' } })
    expect((await nodeByTitle(worker, 'Idea'))?.kind).toBe('note')

    const converted = await cli.run(['node', 'convert', '--node', 'Idea', '--kind', 'task'])
    expect(converted.status, converted.stderr).toBe(0)
    expect(converted.json()).toMatchObject({
      changed: true,
      from: 'note',
      warnings: [],
      node: {
        id: idea.id,
        kind: 'task',
        title: 'Check the token refresh ...',
        spaceId: REVIEW,
        frame: { x: 2420, y: 40 },
        data: { requirement: 'Check the token refresh\nbefore release', status: 'todo' },
      },
    })
    const tasks = await cli.run(['task', 'list', '--space', 'Review'])
    expect(tasks.json().nodes).toEqual([
      {
        id: idea.id,
        title: 'Check the token refresh ...',
        space: 'Review',
        status: 'todo',
        priority: expect.any(String),
      },
    ])

    const again = await cli.run(['node', 'convert', '--node', idea.id, '--kind', 'task'])
    expect(again.status, again.stderr).toBe(0)
    expect(again.json()).toMatchObject({ changed: false, from: 'task' })

    const wrong = await cli.run(['node', 'convert', '--node', idea.id, '--kind', 'website'])
    expect(wrong.status).toBe(2)
  })
})

test('"Put a note in the Review space" when Review is full and boxed in: it grows and pushes', async () => {
  // Review (2400, 0, 1000×800) is full; Spaces sit 24 px from it on every side, as after
  // canvas arrange. The app would grow Review and push its neighbours aside: so does the CLI.
  const full = { ...note('note-full', 'Checklist', 2424, 24), width: 952, height: 752 }
  const neighbour = (id: string, name: string, frame: ReturnType<typeof rect>) => ({
    id,
    name,
    directoryPath: '/unused',
    nodeIds: [],
    rect: frame,
  })
  await withAgentRequest(
    {
      nodes: [full],
      reviewNodeIds: [full.id],
      extraSpaces: [
        neighbour('space-west', 'West', rect(2024, 0, 352, 800)),
        neighbour('space-east', 'East', rect(3424, 0, 600, 800)),
        neighbour('space-north', 'North', rect(2400, -424, 1000, 400)),
        neighbour('space-south', 'South', rect(2400, 824, 1000, 400)),
      ],
    },
    async ({ worker, cli }) => {
      const before = await listSpaces(worker)
      const created = await cli.run([
        'node',
        'create',
        'note',
        '--space',
        'Review',
        '--title',
        'Follow-up',
        '--text',
        'Check the release notes',
      ])
      expect(created.status, created.stderr).toBe(0)
      const result = created.json()
      expect(result.warnings).toBeUndefined()
      expect(result.spaceId).toBe(REVIEW)
      expect(result.pushed).toEqual([
        {
          id: 'space-south',
          kind: 'space',
          title: 'South',
          from: { x: 2400, y: 824 },
          to: { x: 2400, y: expect.any(Number) },
        },
      ])
      const after = await listSpaces(worker)
      const review = after.find(space => space.id === REVIEW)!
      const placed = (await listNodes(worker)).find(node => node.id === result.node.id)!
      expect(review.nodeIds).toContain(placed.id)
      expect(isRectInsideRect(placed.frame, review.rect!)).toBe(true)
      // Beside the existing content, not across the canvas.
      expect(placed.frame.x).toBeLessThan(3400)
      expect(after.find(space => space.id === 'space-south')!.rect!.y).toBe(result.pushed[0].to.y)
      expect(after.find(space => space.id === MAIN)!.rect).toEqual(
        before.find(space => space.id === MAIN)!.rect,
      )
      expectDisjointSpaces(after)

      const fields = await cli.run([
        'node',
        'create',
        'note',
        '--space',
        'Review',
        '--title',
        'Second',
        '--fields',
        'id,pushed.id',
      ])
      expect(fields.status, fields.stderr).toBe(0)
      expect(Object.keys(fields.json()).sort()).toEqual([
        'changed',
        'node',
        'projectId',
        'pushed',
        'revision',
        'spaceId',
      ])
      expectDisjointSpaces(await listSpaces(worker))
    },
  )
})
