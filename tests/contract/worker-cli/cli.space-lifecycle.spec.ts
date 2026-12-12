import { expect, test } from '@playwright/test'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import type { PersistedAppStateContract } from '../../../src/shared/contracts/persistedAppState'
import type { GetSpaceResult } from '../../../src/shared/contracts/dto'
import type { CreateNodeResult, GetNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { withWorker, type Binding, type WorkerFixture } from './fixture'
import { alive, settledNewProcesses } from './processes'
import { jsonOutput, terminalCommand } from './terminal'

const projectId = 'space-lifecycle-project'
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })

async function opencove(worker: WorkerFixture, shell: Binding, label: string, ...args: string[]) {
  return terminalCommand(worker, shell, ['opencove', ...args].map(shellWord).join(' '), label)
}

function failure(output: string) {
  const compact = output.replaceAll('\n', '')
  const exit = Number(compact.match(/\bexit=(\d+)\b/)?.[1])
  const start = compact.indexOf('{"error"')
  return { exit, error: JSON.parse(compact.slice(start, compact.lastIndexOf('}') + 1)).error }
}

async function space(worker: WorkerFixture, spaceId: string) {
  return (await worker.invoke<GetSpaceResult>('space.get', { spaceId }, 'query')).space
}

async function position(worker: WorkerFixture, nodeId: string) {
  return (await worker.invoke<GetNodeResult>('node.get', { nodeId }, 'query')).node.frame
}

test('space move and space archive keep the canvas consistent from a real terminal', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell framing is used here')
  test.setTimeout(180_000)
  await withWorker(async worker => {
    await worker.seed(
      projectId,
      [
        {
          id: 'note-brief',
          kind: 'note',
          title: 'Brief',
          position: { x: 40, y: 2040 },
          width: 300,
          height: 200,
          task: { text: 'Scope' },
        },
      ],
      [
        {
          id: 'space-runner',
          name: 'Runner',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: rect(0, 0, 1600, 1000),
        },
        {
          id: 'space-review',
          name: 'Review',
          directoryPath: worker.workspace,
          nodeIds: ['note-brief'],
          rect: rect(0, 2000, 1600, 1000),
        },
        {
          id: 'space-notes',
          name: 'Notes',
          parentSpaceId: 'space-review',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: rect(800, 2400, 600, 400),
        },
        {
          id: 'space-planning',
          name: 'Planning',
          directoryPath: worker.workspace,
          nodeIds: [],
          rect: rect(2000, 2000, 800, 600),
        },
      ],
    )
    // The person's shell: an interactive bash, whose agent activity the Worker observes.
    const runner = await worker.createTerminal(
      projectId,
      'terminal',
      'space-runner',
      process.platform === 'win32' ? undefined : '/bin/bash',
    )
    const before = new Set(await worker.liveProcesses())
    const created = await worker.invoke<CreateNodeResult>('node.create', {
      projectId,
      kind: 'terminal',
      title: 'Victim',
      space: { kind: 'spaceId', spaceId: 'space-review' },
      frame: rect(40, 2300, 700, 500),
      data: { shell: '/bin/sh' },
    })
    const victim = { nodeId: created.node.id, sessionId: created.node.sessionId! }
    const victimPids = await settledNewProcesses(() => worker.liveProcesses(), before)
    expect(victimPids.length, 'the terminal in scope owns a process').toBeGreaterThan(0)
    const victimFrame = await position(worker, victim.nodeId)

    // Move with contents: boundary, member nodes and the child Space shift together.
    const moved = jsonOutput(
      await opencove(
        worker,
        runner,
        'MOVE',
        'space',
        'move',
        '--space',
        'Review',
        '--by',
        '0,1500',
      ),
    )
    expect(moved).toMatchObject({
      changed: true,
      rect: rect(0, 3500, 1600, 1000),
      delta: { dx: 0, dy: 1500 },
      movedSpaceIds: ['space-review', 'space-notes'],
    })
    expect(new Set(moved.movedNodeIds as string[])).toEqual(new Set(['note-brief', victim.nodeId]))
    expect((await space(worker, 'space-notes')).rect).toEqual(rect(800, 3900, 600, 400))
    expect(await position(worker, 'note-brief')).toMatchObject({ x: 40, y: 3540 })
    expect(await position(worker, victim.nodeId)).toMatchObject({
      x: victimFrame.x,
      y: victimFrame.y + 1500,
    })
    expect(new Set((await space(worker, 'space-review')).nodeIds)).toEqual(
      new Set(['note-brief', victim.nodeId]),
    )
    expect(victimPids.filter(alive), 'moving never touches runtimes').toEqual(victimPids)

    // Reparent: nest Planning in Review, then un-nest Notes to the root canvas.
    const nested = jsonOutput(
      await opencove(
        worker,
        runner,
        'NEST',
        'space',
        'move',
        '--space',
        'Planning',
        '--to',
        'Review',
        '--x',
        '40',
        '--y',
        '4600',
      ),
    )
    expect(nested).toMatchObject({
      parentSpaceId: 'space-review',
      resizedSpaceIds: ['space-review'],
    })
    const unnested = jsonOutput(
      await opencove(
        worker,
        runner,
        'UNNEST',
        'space',
        'move',
        '--space',
        'Notes',
        '--root-canvas',
        '--x',
        '3000',
        '--y',
        '0',
      ),
    )
    expect(unnested).toMatchObject({ parentSpaceId: null, previousParentSpaceId: 'space-review' })

    // Dry run lists the scope and changes nothing.
    const { revision } = await worker.invoke<{ revision: number }>('sync.state', null, 'query')
    const preview = jsonOutput(
      await opencove(
        worker,
        runner,
        'PREVIEW',
        'space',
        'archive',
        '--space',
        'Review',
        '--dry-run',
      ),
    )
    expect(preview).toMatchObject({
      dryRun: true,
      changed: true,
      spaces: [{ id: 'space-review' }, { id: 'space-planning', parentSpaceId: 'space-review' }],
      sessions: [{ nodeId: victim.nodeId, sessionId: victim.sessionId, kind: 'terminal' }],
      requiresIncludingSelf: false,
    })
    expect(new Set((preview.nodes as { id: string }[]).map(node => node.id))).toEqual(
      new Set(['note-brief', victim.nodeId]),
    )
    expect((await worker.invoke<{ revision: number }>('sync.state', null, 'query')).revision).toBe(
      revision,
    )
    expect(victimPids.filter(alive)).toEqual(victimPids)

    // Self protection: the caller's own Space is refused without --including-self.
    const refused = failure(
      await opencove(worker, runner, 'SELF', 'space', 'archive', '--space', 'Runner', '-o', 'json'),
    )
    expect(refused.exit).toBe(2)
    expect(refused.error).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'including_self_required', nodeId: runner.nodeId },
    })
    expect(refused.error.message).toContain('Nothing was changed.')
    expect(refused.error.next).toEqual([
      'opencove space archive --space Runner -o json --including-self',
    ])
    expect((await space(worker, 'space-runner')).nodeIds).toEqual([runner.nodeId])

    // Archive: nodes and Spaces go, the terminal in scope stops, one record is written.
    const archived = jsonOutput(
      await opencove(worker, runner, 'ARCHIVE', 'space', 'archive', '--space', 'Review'),
    )
    expect(archived).toMatchObject({
      changed: true,
      archiveRecordId: expect.any(String),
      runtimeCleanup: { attempted: true, ok: true, failedNodeIds: [] },
    })
    await expect(worker.invoke('node.get', { nodeId: victim.nodeId }, 'query')).rejects.toThrow(
      /node\.not_found/,
    )
    await expect.poll(() => victimPids.filter(alive), { timeout: 20_000 }).toEqual([])
    const { state } = await worker.invoke<{ state: PersistedAppStateContract<object> }>(
      'sync.state',
      null,
      'query',
    )
    const project = state.workspaces.find(candidate => candidate.id === projectId)!
    expect(project.spaces?.map(candidate => candidate.id).sort()).toEqual([
      'space-notes',
      'space-runner',
    ])
    expect(project.nodes.map(node => node.id)).toEqual([runner.nodeId])
    expect(project.spaceArchiveRecords).toHaveLength(1)
    expect(project.spaceArchiveRecords?.[0]).toMatchObject({
      id: archived.archiveRecordId,
      space: { id: 'space-review', name: 'Review' },
      spaces: [{ id: 'space-review' }, { id: 'space-planning' }],
    })
  })
})
