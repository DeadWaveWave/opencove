import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import {
  REVIEW,
  argvOfNext,
  listNodes,
  note,
  spaceByName,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

test('a Space frame never silently covers a node that is not its member', async () => {
  const loose = note('note-loose', 'Loose', 2400, 1000)
  await withAgentRequest({ nodes: [loose] }, async ({ worker, cli }) => {
    const refused = await cli.run(['space', 'update', '--space', 'Review', '--height', '1300'])
    expect(refused.status).toBe(1)
    expect(refused.stdout).toBe('')
    const error = refused.error()
    expect(error.code).toBe('layout.would_overlap')
    expect(error.message).toContain('"Loose"')
    expect(error.message).toContain('Nothing was changed.')
    expect(error.next).toEqual([
      `opencove node move --node note-loose --to ${REVIEW}`,
      `opencove space move --space ${REVIEW} --near note-loose`,
    ])
    // --allow-overlap is for sibling Spaces only.
    const allowed = await cli.run([
      'space',
      'update',
      '--space',
      'Review',
      '--height',
      '1300',
      '--allow-overlap',
    ])
    expect(allowed.error().code).toBe('layout.would_overlap')
    expect((await spaceByName(worker, 'Review'))!.rect).toMatchObject({ height: 800 })

    const moved = await cli.run(argvOfNext(error.next[1]))
    expect(moved.status, moved.stderr).toBe(0)
    const review = (await spaceByName(worker, 'Review'))!
    expect(review.nodeIds).not.toContain('note-loose')
  })
})

test('"Group A and B" pushes C aside as Create Space does, and never makes it a member', async () => {
  const nodes = [
    note('note-a', 'Alpha', 0, 1600),
    note('note-c', 'Gamma', 400, 1600),
    note('note-b', 'Beta', 800, 1600),
  ]
  await withAgentRequest({ nodes }, async ({ worker, cli }) => {
    const argv = ['space', 'create', '--name', 'Group', '--move', 'Alpha', '--move', 'Beta']
    const dry = await cli.run([...argv, '--dry-run', '-q'])
    expect(dry.status, dry.stderr).toBe(0)
    expect(dry.stdout).toBe('')
    expect(await spaceByName(worker, 'Group')).toBeUndefined()

    const created = await cli.run(argv)
    expect(created.status, created.stderr).toBe(0)
    const result = created.json()
    expect(result).toMatchObject({ wrappedNodeIds: ['note-a', 'note-b'], warnings: [] })
    expect(result.pushed).toEqual([
      expect.objectContaining({
        id: 'note-c',
        kind: 'node',
        title: 'Gamma',
        from: { x: 400, y: 1600 },
      }),
    ])
    const group = (await spaceByName(worker, 'Group'))!
    expect(group.nodeIds.toSorted()).toEqual(['note-a', 'note-b'])
    const gamma = (await listNodes(worker)).find(node => node.id === 'note-c')!
    expect(gamma.frame).toMatchObject(result.pushed[0].to)
    expect(rectsOverlap(gamma.frame, group.rect!)).toBe(false)
  })
})

test('"Make the Review space roomier" grows each side as far as it can', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const argv = ['space', 'update', '--space', 'Review', '--grow', '500']
    const dry = await cli.run([...argv, '--dry-run'])
    expect(dry.status, dry.stderr).toBe(0)
    const expected = {
      // Main ends at x 2000; the left side keeps the 24-unit gap.
      grown: { left: 376, top: 500, right: 500, bottom: 500 },
      to: { x: 2024, y: -500, width: 1876, height: 1800 },
      warnings: ['grow_limited'],
    }
    expect(dry.json()).toMatchObject({ dryRun: true, ...expected })
    expect((await spaceByName(worker, 'Review'))!.rect).toMatchObject({ x: 2400, width: 1000 })

    const grown = await cli.run(argv)
    expect(grown.status, grown.stderr).toBe(0)
    expect(grown.json()).toMatchObject({ changed: true, dryRun: false, ...expected })
    expect(grown.json().limitedBy).toEqual([
      {
        side: 'left',
        wanted: 500,
        got: 376,
        by: { kind: 'space', id: 'request-main', name: 'Main', distance: 400 },
      },
    ])
    expect(grown.stderr).toContain(
      'Notice: grew top 500, right 500, bottom 500; left 376 of 500 (Space "Main" is 400 away).',
    )
    const main = (await spaceByName(worker, 'Main'))!.rect!
    expect(rectsOverlap(main, (await spaceByName(worker, 'Review'))!.rect!)).toBe(false)
  })
})
