import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import {
  MAIN,
  REVIEW,
  argvOfNext,
  listNodes,
  note,
  spaceByName,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Make the Review space a bit bigger" takes plain width and height', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const grown = await cli.run([
      'space',
      'update',
      '--space',
      'Review',
      '--width',
      '1200',
      '--height',
      '900',
    ])
    expect(grown.status, grown.stderr).toBe(0)
    expect(grown.json()).toMatchObject({
      changed: true,
      dryRun: false,
      from: { x: 2400, y: 0, width: 1000, height: 800 },
      to: { x: 2400, y: 0, width: 1200, height: 900 },
      warnings: [],
    })
    expect((await spaceByName(worker, 'Review'))!.rect).toEqual(grown.json().to)
  })
})

test('a boundary dropped on a sibling is refused with a next command that works as written', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const refused = await cli.run(['space', 'update', '--space', 'Review', '--x', '1000'])
    expect(refused.status).toBe(1)
    expect(refused.stdout).toBe('')
    const error = refused.error()
    expect(error.code).toBe('layout.would_overlap')
    expect(error.message).toContain('Nothing was changed.')
    expect((await spaceByName(worker, 'Review'))!.rect).toMatchObject({ x: 2400 })

    const next = (error.next as string[])[0]
    expect(next).toBe(`opencove space move --space ${REVIEW} --near ${MAIN}`)
    const placed = await cli.run(argvOfNext(next))
    expect(placed.status, placed.stderr).toBe(0)
    const main = (await spaceByName(worker, 'Main'))!.rect!
    const review = (await spaceByName(worker, 'Review'))!.rect!
    expect(rectsOverlap(main, review)).toBe(false)
  })
})

test('"Group these two notes in a new space" wraps them where they are', async () => {
  const alpha = note('note-alpha', 'Alpha', 0, 1600)
  const beta = note('note-beta', 'Beta', 400, 1700)
  await withAgentRequest({ nodes: [alpha, beta] }, async ({ worker, cli }) => {
    const created = await cli.run([
      'space',
      'create',
      '--name',
      'Group',
      '--move',
      'Alpha',
      '--move',
      'Beta',
    ])
    expect(created.status, created.stderr).toBe(0)
    expect(created.json()).toMatchObject({
      name: 'Group',
      parentSpaceId: null,
      wrappedNodeIds: ['note-alpha', 'note-beta'],
      movedNodeIds: [],
      warnings: [],
    })
    const group = (await spaceByName(worker, 'Group'))!
    expect(group.nodeIds.toSorted()).toEqual(['note-alpha', 'note-beta'])
    const frames = new Map((await listNodes(worker)).map(node => [node.id, node.frame]))
    expect(frames.get('note-alpha')).toMatchObject({ x: 0, y: 1600 })
    expect(frames.get('note-beta')).toMatchObject({ x: 400, y: 1700 })
    const main = (await spaceByName(worker, 'Main'))!.rect!
    expect(rectsOverlap(main, group.rect!)).toBe(false)
  })
})
