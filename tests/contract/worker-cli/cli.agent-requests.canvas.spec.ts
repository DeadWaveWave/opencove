import { expect, test } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { CreateNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { alive, settledNewProcesses } from './processes'
import {
  MAIN,
  REVIEW,
  argvOfNext,
  listNodes,
  listSpaces,
  note,
  persistedProject,
  projectId,
  rect,
  withAgentRequest,
} from './agent-requests.helpers'

test.setTimeout(120_000)

const task = (id: string, title: string, status: string) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x: 800, y: 300 },
  width: 300,
  height: 200,
  task: { requirement: title, status, priority: 'medium', tags: [], linkedAgentNodeId: null },
})

test('"Tidy up this space" takes one command and leaves no two windows overlapping', async () => {
  const overlapping = [
    note('note-a', 'Alpha', 800, 100),
    note('note-b', 'Beta', 820, 120),
    note('note-c', 'Gamma', 840, 140),
  ]
  await withAgentRequest(
    { nodes: overlapping, mainNodeIds: overlapping.map(node => node.id) },
    async ({ worker, cli }) => {
      const members = async () =>
        (await listNodes(worker)).filter(node => node.spaceId === MAIN).map(node => node.frame)
      const overlaps = async () => {
        const frames = await members()
        return frames.flatMap((a, index) => frames.slice(index + 1).map(b => rectsOverlap(a, b)))
      }
      expect(await overlaps(), 'the fixture starts cluttered').toContain(true)

      const arranged = await cli.run(['canvas', 'arrange', '--space', '@self'])
      expect(arranged.status, arranged.stderr).toBe(0)
      expect(await overlaps()).not.toContain(true)
      expect((await listNodes(worker)).filter(node => node.spaceId === MAIN)).toHaveLength(4)
    },
  )
})

test('"Delete the Review space and everything in it" previews, then archives', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  const brief = note('note-brief', 'Brief', 2420, 40, 'Scope')
  await withAgentRequest({ nodes: [brief], reviewNodeIds: [brief.id] }, async ({ worker, cli }) => {
    const before = new Set(await worker.liveProcesses())
    const created = await worker.invoke<CreateNodeResult>('node.create', {
      projectId,
      kind: 'terminal',
      title: 'Victim',
      space: { kind: 'spaceId', spaceId: REVIEW },
      frame: rect(2420, 300, 500, 300),
      data: { shell: '/bin/sh' },
    })
    const victimPids = await settledNewProcesses(() => worker.liveProcesses(), before)
    expect(victimPids.length, 'the terminal in scope owns a process').toBeGreaterThan(0)
    const revision = (await worker.invoke<{ revision: number }>('sync.state', null, 'query'))
      .revision

    const preview = await cli.run(['space', 'archive', '--space', 'Review', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({
      dryRun: true,
      changed: true,
      spaces: [{ id: REVIEW }],
      sessions: [{ nodeId: created.node.id, kind: 'terminal' }],
    })
    expect(new Set((preview.json().nodes as { id: string }[]).map(node => node.id))).toEqual(
      new Set(['note-brief', created.node.id]),
    )
    expect(
      (await worker.invoke<{ revision: number }>('sync.state', null, 'query')).revision,
      'a dry run writes nothing',
    ).toBe(revision)
    expect(victimPids.filter(alive)).toEqual(victimPids)

    const archived = await cli.run(['space', 'archive', '--space', 'Review'])
    expect(archived.status, archived.stderr).toBe(0)
    expect(archived.json()).toMatchObject({ changed: true, archiveRecordId: expect.any(String) })

    expect((await listSpaces(worker)).map(space => space.id)).toEqual([MAIN])
    const ids = (await listNodes(worker)).map(node => node.id)
    expect(ids).not.toContain('note-brief')
    expect(ids).not.toContain(created.node.id)
    await expect.poll(() => victimPids.filter(alive), { timeout: 20_000 }).toEqual([])
    const project = await persistedProject(worker)
    expect(project.spaceArchiveRecords).toHaveLength(1)
    expect(project.spaceArchiveRecords?.[0]).toMatchObject({ id: archived.json().archiveRecordId })
  })
})

test('"Rename this project" takes one command and repeating it changes nothing', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const renamed = await cli.run(['project', 'rename', '--project', '@self', '--name', 'Lab 2'])
    expect(renamed.status, renamed.stderr).toBe(0)
    expect(renamed.json()).toMatchObject({
      changed: true,
      name: 'Lab 2',
      previousName: 'CLI contract',
    })
    expect((await persistedProject(worker)).name).toBe('Lab 2')

    const again = await cli.run(['project', 'rename', '--project', '@self', '--name', 'Lab 2'])
    expect(again.status, again.stderr).toBe(0)
    expect(again.json()).toMatchObject({ changed: false, name: 'Lab 2' })
    expect((await persistedProject(worker)).name).toBe('Lab 2')
  })
})

test('"Make the terminal on the left bigger" reads the tree, then updates without a kind', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const open = async (x: number) =>
      (
        await worker.invoke<CreateNodeResult>('node.create', {
          projectId,
          kind: 'terminal',
          title: 'Shell',
          space: { kind: 'spaceId', spaceId: MAIN },
          frame: rect(x, 600, 500, 300),
          data: { shell: '/bin/sh' },
        })
      ).node
    // Created right-hand first: reading order, not creation order, decides which is "left".
    const right = await open(1000)
    const left = await open(60)

    const tree = await cli.run(['tree'])
    expect(tree.status, tree.stderr).toBe(0)
    const shells = [...tree.stdout.matchAll(/terminal\s+Shell\s+(\S+)/g)].map(match => match[1])
    expect(shells).toHaveLength(2)
    expect(left.id.startsWith(shells[0])).toBe(true)
    expect(right.id.startsWith(shells[1])).toBe(true)

    const update = await cli.run([
      'node',
      'update',
      '--node',
      shells[0],
      '--width',
      '760',
      '--height',
      '520',
    ])
    expect(update.status, update.stderr).toBe(0)
    expect(update.json()).toMatchObject({
      frameAdjusted: true,
      appliedFrame: { width: 720, height: 520 },
    })
    const nodes = await listNodes(worker)
    expect(nodes.find(node => node.id === left.id)!.frame).toMatchObject({
      // 760 exceeds the terminal maximum (720 x 520): the window grows to the largest allowed size.
      width: 720,
      height: 520,
    })
    expect(nodes.find(node => node.id === right.id)!.frame).toMatchObject({
      width: 500,
      height: 300,
    })
  })
})

test('"Open example.com in a pinned website node" takes one command', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const created = await cli.run(['node', 'create', 'website', '--url', 'example.com', '--pinned'])
    expect(created.status, created.stderr).toBe(0)
    const id = created.json().node.id as string
    const detail = await worker.invoke<{
      node: { spaceId: string; data: Record<string, unknown> }
    }>('node.get', { nodeId: id }, 'query')
    expect(detail.node.spaceId).toBe(MAIN)
    expect(detail.node.data).toMatchObject({
      kind: 'website',
      url: 'https://example.com/',
      pinned: true,
    })
    expect(created.json().warnings ?? []).not.toContain('space_overlap')
  })
})

test('"Mark the task done and attach the result" takes two commands', async () => {
  await withAgentRequest(
    { nodes: [task('task-fix', 'Fix login', 'doing')], mainNodeIds: ['task-fix'] },
    async ({ worker, cli }) => {
      const done = await cli.run(['node', 'update', '--node', 'Fix login', '--status', 'done'])
      expect(done.status, done.stderr).toBe(0)
      const result = await cli.run(
        ['node', 'create', 'note', '--near', 'Fix login', '--text-file', '-'],
        { stdin: 'Result: the login flow works.\n' },
      )
      expect(result.status, result.stderr).toBe(0)

      const get = (nodeId: string) =>
        worker.invoke<{ node: { spaceId: string; data: Record<string, unknown> } }>(
          'node.get',
          { nodeId },
          'query',
        )
      expect((await get('task-fix')).node.data).toMatchObject({ kind: 'task', status: 'done' })
      const attached = await get(result.json().node.id)
      expect(attached.node.spaceId).toBe(MAIN)
      expect(attached.node.data).toMatchObject({ kind: 'note' })
      expect(String(attached.node.data.text)).toContain('the login flow works')
    },
  )
})

test('"Close this space" and "remove this project" are refused for the caller own container', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const spacesBefore = await listSpaces(worker)
    const nodesBefore = (await listNodes(worker)).map(node => node.id)
    const archive = await cli.run(['space', 'archive', '--space', '@self'])
    expect(archive.status).toBe(2)
    expect(archive.error().message).toContain('Nothing was changed.')
    expect(archive.error().next).toEqual([
      'opencove space archive --space "@self" --including-self',
    ])

    const remove = await cli.run(['project', 'remove', '--project', '@self'])
    expect(remove.status).toBe(2)
    expect(remove.error()).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'including_self_required' },
    })
    expect(remove.error().next).toEqual([
      'opencove project remove --project "@self" --including-self',
    ])

    expect(await listSpaces(worker)).toEqual(spacesBefore)
    expect((await listNodes(worker)).map(node => node.id)).toEqual(nodesBefore)
    expect((await persistedProject(worker)).name).toBe('CLI contract')
  })
})

test('a guessed unknown verb answers with a next command that works as written', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const guess = await cli.run(['node', 'rename', '--node', 'Progress', '--title', 'Status'])
      expect(guess.status).toBe(2)
      expect(guess.error().message).toContain('Nothing was changed.')
      expect((await listNodes(worker)).some(node => node.title === 'Status')).toBe(false)
      const next = await cli.run(argvOfNext(guess.error().next[0]))
      expect(next.status, next.stderr).toBe(0)
      expect((await listNodes(worker)).find(node => node.id === 'note-progress')!.title).toBe(
        'Status',
      )
    },
  )
})

test('a positional target runs like the option form; a positional destination answers with next', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ cli }) => {
      const guess = await cli.run(['node', 'get', 'Progress'])
      expect(guess.status, guess.stderr).toBe(0)
      expect(guess.json().node).toMatchObject({ id: 'note-progress', title: 'Progress' })
      const move = await cli.run(['node', 'move', 'Progress', 'Review'])
      expect(move.status).toBe(2)
      expect(move.error().next).toEqual(['opencove node move --node Progress --to Review'])
      const next = await cli.run(argvOfNext(move.error().next[0]))
      expect(next.status, next.stderr).toBe(0)
      expect(next.json()).toMatchObject({ changed: true })
    },
  )
})

test('repeating "node move --to Review" reports changed:false', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const first = await cli.run(['node', 'move', '--node', 'Progress', '--to', 'Review'])
      expect(first.json()).toMatchObject({ changed: true })
      const snapshot = await listSpaces(worker)
      const again = await cli.run(['node', 'move', '--node', 'Progress', '--to', 'Review'])
      expect(again.status, again.stderr).toBe(0)
      expect(again.json()).toMatchObject({ changed: false, spaceId: REVIEW })
      expect(await listSpaces(worker)).toEqual(snapshot)
    },
  )
})

test('guessing "space delete" answers with the archive dry-run command', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const before = await listSpaces(worker)
    const guess = await cli.run(['space', 'delete', '--space', 'Review'])
    expect(guess.status).toBe(2)
    // The preview first, then the command itself.
    expect(guess.error().next).toEqual([
      'opencove space archive --space Review --dry-run',
      'opencove space archive --space Review',
    ])
    expect(await listSpaces(worker)).toEqual(before)
    const next = await cli.run(argvOfNext(guess.error().next[0]))
    expect(next.status, next.stderr).toBe(0)
    expect(next.json()).toMatchObject({ dryRun: true })
  })
})

test('the "node rename" redirect does not ask the caller to know the node kind', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ cli }) => {
      const guess = await cli.run(['node', 'rename', '--node', 'Progress', '--title', 'Status'])
      expect(guess.error().next).toEqual(['opencove node update --node Progress --title Status'])
    },
  )
})
