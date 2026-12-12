import { execFile } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { ListSpacesResult } from '../../../src/shared/contracts/dto'
import { withWorker, type WorkerFixture } from './fixture'

const projectId = 'layout-project'
const note = (id: string, x: number, y: number) => ({
  id,
  kind: 'note' as const,
  title: id,
  position: { x, y },
  width: 300,
  height: 200,
  task: { text: '' },
})

/** The production CLI as an external caller of this Worker (no OpenCove session identity). */
function cli(worker: WorkerFixture, args: string[]) {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('OPENCOVE_')) {
      env[key] = value
    }
  }
  return new Promise<{ status: number; stdout: string; stderr: string }>(done => {
    execFile(
      process.execPath,
      [resolve('out/cli/opencove.mjs'), ...args],
      {
        env: {
          ...env,
          OPENCOVE_CONTROL_URL: worker.endpoint(),
          OPENCOVE_CONTROL_TOKEN: worker.token,
        },
        encoding: 'utf8',
        timeout: 30_000,
      },
      (error, stdout, stderr) =>
        done({ status: error ? Number(error.code ?? 1) : 0, stdout, stderr }),
    )
  })
}

async function layout(worker: WorkerFixture) {
  const { spaces } = await worker.invoke<ListSpacesResult>('space.list', { projectId }, 'query')
  const byName = new Map(spaces.map(space => [space.name, space]))
  return {
    spaces: byName,
    members: (name: string) => byName.get(name)!.nodeIds,
    rect: (name: string) => byName.get(name)!.rect!,
  }
}

function expectDisjoint(view: Awaited<ReturnType<typeof layout>>) {
  const names = [...view.spaces.keys()]
  for (const [i, a] of names.entries()) {
    for (const b of names.slice(i + 1)) {
      expect(rectsOverlap(view.rect(a), view.rect(b)), `${a} and ${b} overlap`).toBe(false)
    }
  }
}

test('real Worker refuses overlapping explicit coordinates and moves membership with node move', async () => {
  test.setTimeout(120_000)
  await withWorker(async worker => {
    await worker.seed(
      projectId,
      [note('note-main', 100, 100), note('note-review', -1100, -500)],
      [
        {
          id: 'space-main',
          name: 'Main',
          directoryPath: worker.workspace,
          nodeIds: ['note-main'],
          rect: { x: 0, y: 0, width: 1000, height: 800 },
        },
        {
          id: 'space-review',
          name: 'Review',
          directoryPath: worker.workspace,
          nodeIds: ['note-review'],
          rect: { x: -1200, y: -600, width: 900, height: 700 },
        },
        {
          id: 'space-notes',
          name: 'Notes',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: { x: 1200, y: 0, width: 800, height: 800 },
        },
      ],
    )
    const before = await layout(worker)
    expectDisjoint(before)

    // Scenario 1: coordinates inside another Space used to grow "Main" over "Review". They never
    // change membership, so no flag waives the refusal and "next" is the move itself.
    const update = await cli(worker, [
      'node',
      'update',
      'note',
      '--node',
      'note-main',
      '--frame',
      '{"x":-860,"y":-360}',
    ])
    expect(update.status, update.stderr).toBe(2)
    expect(update.stdout).toBe('')
    const updateError = JSON.parse(update.stderr).error
    expect(updateError).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'inside_other_space', spaceId: 'space-review' },
    })
    expect(updateError.message).toContain('Nothing was changed.')
    expect(updateError.next).toContain('opencove node move --node note-main --to space-review')
    expect(JSON.stringify(updateError.next)).not.toContain('--allow-overlap')
    const afterUpdate = await layout(worker)
    expect(afterUpdate.rect('Main')).toEqual(before.rect('Main'))
    expect(afterUpdate.members('Main')).toEqual(['note-main'])

    // Scenario 2: a create far outside "Main" used to grow it over "Notes".
    const create = await cli(worker, [
      'node',
      'create',
      'note',
      '--project',
      projectId,
      '--space',
      'space-main',
      '--x',
      '5000',
      '--y',
      '5000',
    ])
    expect(create.status, create.stderr).toBe(1)
    expect(JSON.parse(create.stderr).error.code).toBe('layout.would_overlap')
    const afterCreate = await layout(worker)
    expect(afterCreate.members('Main')).toEqual(['note-main'])
    expect(afterCreate.rect('Main')).toEqual(before.rect('Main'))

    // The kind is read from the node; options of other kinds are refused.
    const renamed = await cli(worker, ['node', 'update', '--node', 'note-main', '--title', 'Plan'])
    expect(renamed.status, renamed.stderr).toBe(0)
    expect(JSON.parse(renamed.stdout).node).toMatchObject({ id: 'note-main', title: 'Plan' })
    const wrongKind = await cli(worker, [
      'node',
      'update',
      '--node',
      'note-main',
      '--url',
      'example.com',
    ])
    expect(wrongKind.status).toBe(2)

    // node move changes membership; every sibling rectangle stays disjoint.
    const dryRun = await cli(worker, [
      'node',
      'move',
      '--node',
      'note-main',
      '--to',
      'Review',
      '--dry-run',
    ])
    expect(dryRun.status, dryRun.stderr).toBe(0)
    expect(JSON.parse(dryRun.stdout)).toMatchObject({ changed: true, dryRun: true })
    expect((await layout(worker)).members('Main')).toEqual(['note-main'])

    const moved = await cli(worker, ['node', 'move', '--node', 'note-main', '--to', 'Review'])
    expect(moved.status, moved.stderr).toBe(0)
    expect(JSON.parse(moved.stdout)).toMatchObject({
      changed: true,
      spaceId: 'space-review',
      nodes: [{ id: 'note-main', fromSpaceId: 'space-main', spaceId: 'space-review' }],
      warnings: [],
    })
    const afterMove = await layout(worker)
    expect(afterMove.members('Main')).toEqual([])
    expect(afterMove.members('Review')).toEqual(['note-review', 'note-main'])
    expect(afterMove.rect('Main')).toEqual(before.rect('Main'))
    expectDisjoint(afterMove)

    const again = await cli(worker, ['node', 'move', '--node', 'note-main', '--to', 'Review'])
    expect(JSON.parse(again.stdout)).toMatchObject({ changed: false })

    // A node selected with the wrong --space says where it is, and the first next command is
    // the caller's own with that Space.
    const scoped = await cli(worker, [
      'node',
      'get',
      '--node',
      'note-main',
      '--space',
      'space-main',
    ])
    expect(scoped.status).toBe(1)
    const next = JSON.parse(scoped.stderr).error.next as string[]
    expect(next[0]).toBe('opencove node get --node note-main --space space-review')
    const there = await cli(worker, next[0].split(' ').slice(1))
    expect(there.status, there.stderr).toBe(0)
  })
})
