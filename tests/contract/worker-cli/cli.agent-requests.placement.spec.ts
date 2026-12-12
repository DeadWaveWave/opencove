import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import { listSpaces, note, rect, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

type Frame = ReturnType<typeof rect>

/** "Drafts" sits 36 px left of Main and its two notes leave no room for a terminal window. */
const drafts = {
  extraSpaces: [
    {
      id: 'request-drafts',
      name: 'Drafts',
      directoryPath: '/tmp',
      nodeIds: ['note-first', 'note-second'],
      rect: rect(-600, 0, 564, 772),
    },
  ],
  nodes: [note('note-first', 'First', -576, 24), note('note-second', 'Second', -576, 400)],
}

test('"Run a terminal in Drafts" never grows Drafts over its neighbour Main', async () => {
  await withAgentRequest(drafts, async ({ cli }) => {
    for (const title of ['Shell A', 'Shell B', 'Shell C']) {
      const run = await cli.run([
        'terminal',
        'run',
        'node -e "setTimeout(() => {}, 600000)"',
        '--space',
        'Drafts',
        '--title',
        title,
      ])
      expect(run.status, run.stderr).toBe(0)
      expect(run.json().warnings ?? []).toEqual([])
    }
    const listed = await cli.run([
      'space',
      'list',
      '--project',
      'request-project',
      '--fields',
      'name,rect',
    ])
    expect(listed.status, listed.stderr).toBe(0)
    const rows = (listed.json().spaces ?? listed.json()) as { name: string; rect: Frame }[]
    const named = (name: string) => rows.find(row => row.name === name)!.rect
    expect(rectsOverlap(named('Drafts'), named('Main')), JSON.stringify(rows)).toBe(false)
    for (const [index, a] of rows.entries()) {
      for (const b of rows.slice(index + 1)) {
        expect(rectsOverlap(a.rect, b.rect), `${a.name} / ${b.name}`).toBe(false)
      }
    }
  })
})

test('"Run a terminal in Inbox" never grows the child Space over a note of its parent', async () => {
  const beside = note('note-beside', 'Beside', 1400, 40)
  const inbox = {
    id: 'request-inbox',
    name: 'Inbox',
    parentSpaceId: 'request-main',
    directoryPath: '/tmp',
    nodeIds: ['note-inbox'],
    rect: rect(800, 40, 564, 248),
  }
  await withAgentRequest(
    {
      nodes: [beside, note('note-inbox', 'Inside', 824, 64)],
      mainNodeIds: ['note-beside'],
      extraSpaces: [inbox],
    },
    async ({ worker, cli }) => {
      for (const title of ['Shell A', 'Shell B']) {
        const run = await cli.run([
          'terminal',
          'run',
          'node -e "setTimeout(() => {}, 600000)"',
          '--space',
          'Inbox',
          '--title',
          title,
        ])
        expect(run.status, run.stderr).toBe(0)
        expect(run.json().warnings ?? []).toEqual([])
      }
      const grown = (await listSpaces(worker)).find(space => space.name === 'Inbox')!.rect!
      expect(rectsOverlap(grown, rect(1400, 40, 300, 200)), JSON.stringify(grown)).toBe(false)
    },
  )
})
