import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { ListNodesResult } from '../../../src/shared/contracts/dto/nodeControl'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'
import {
  MAIN,
  REVIEW,
  callerForNode,
  note,
  personCli,
  prepareRequestWorker,
  projectId,
  rect,
  startAgent,
  type CliCaller,
  type CliResult,
} from './agent-requests.helpers'
import { withWorker, type WorkerFixture } from './fixture'

test.setTimeout(120_000)

const BETA = 'request-beta'
const BETA_REVIEW = 'beta-review'

const task = (id: string, title: string, x: number, y: number) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x, y },
  width: 300,
  height: 200,
  task: {
    requirement: title,
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  },
})

const mainNodes = [
  note('note-block', 'Blocker', 900, 100),
  note('note-brief-main', 'Brief', 900, 400),
  task('task-spec', 'Spec', 1300, 100),
  task('task-plan', 'Plan', 1300, 400),
]
const reviewNodes = [
  note('note-brief-review', 'Brief', 2500, 100),
  note('note-anchor', 'Anchor', 2500, 400),
]

type World = { worker: WorkerFixture; agentId: string; cli: CliCaller }

/**
 * Two projects: the default one with Spaces Main (the agent "Builder" and its notes and tasks) and
 * Review, and "Beta" with a Space "Review" and a loose note "Report" on its root canvas.
 */
async function withTwoProjects(run: (world: World) => Promise<void>) {
  await withWorker(
    async worker => {
      const betaPath = join(worker.root, 'beta')
      await mkdir(betaPath)
      const seeded = await worker.invoke<{ ok: boolean }>('sync.writeWorkspaceStateRaw', {
        raw: JSON.stringify({
          formatVersion: 1,
          activeWorkspaceId: projectId,
          settings: {
            agentControlLevel: 'operator',
            agentFullAccess: false,
            defaultProvider: 'claude-code',
          },
          workspaces: [
            {
              id: projectId,
              name: 'CLI contract',
              path: worker.workspace,
              activeSpaceId: null,
              nodes: [...mainNodes, ...reviewNodes],
              spaces: [
                {
                  id: MAIN,
                  name: 'Main',
                  directoryPath: worker.workspace,
                  nodeIds: mainNodes.map(node => node.id),
                  rect: rect(0, 0, 2000, 1200),
                },
                {
                  id: REVIEW,
                  name: 'Review',
                  directoryPath: worker.workspace,
                  nodeIds: reviewNodes.map(node => node.id),
                  rect: rect(2400, 0, 1000, 800),
                },
              ],
            },
            {
              id: BETA,
              name: 'Beta',
              path: betaPath,
              activeSpaceId: null,
              nodes: [note('note-report', 'Report', 100, 1600)],
              spaces: [
                {
                  id: BETA_REVIEW,
                  name: 'Review',
                  directoryPath: betaPath,
                  nodeIds: [],
                  rect: rect(0, 0, 1200, 800),
                },
              ],
            },
          ],
        }),
      })
      expect(seeded.ok).toBe(true)
      for (const [id, rootPath] of [
        [projectId, worker.workspace],
        [BETA, betaPath],
      ]) {
        await worker.invoke('mount.create', {
          projectId: id,
          endpointId: 'local',
          rootPath,
          name: 'Local',
        })
      }
      const agent = await startAgent(worker, {
        title: 'Builder',
        spaceId: MAIN,
        frame: rect(40, 40, 700, 500),
      })
      await run({ worker, agentId: agent.nodeId, cli: await callerForNode(worker, agent.nodeId) })
    },
    { agentSessionScenario: 'claude-prompt-strict', prepare: prepareRequestWorker },
  )
}

async function nodesOf(worker: WorkerFixture, project = projectId) {
  return (await worker.invoke<ListNodesResult>('node.list', { projectId: project }, 'query')).nodes
}

async function nodeById(worker: WorkerFixture, id: string, project = projectId) {
  return (await nodesOf(worker, project)).find(node => node.id === id)
}

/** The `next` lines of an answer, wherever the answer put them. */
const nextOf = (result: CliResult): string[] =>
  (result.status === 0 ? result.json().next : result.error().next) ?? []

/** The words of a printed `opencove …` line after `opencove`, as a shell would split them. */
function argv(command: string): string[] {
  const words = decodeShellWords(command)
  expect(words, command).not.toBeNull()
  expect(words![0]).toBe('opencove')
  return words!.slice(1)
}

const count = (words: string[], word: string) => words.filter(item => item === word).length

const KIND_REFUSAL = (title: string, actual: string) => ({
  code: 'node.unsupported_operation',
  message: `"${title}" is a ${actual}, not a note. Nothing was changed.`,
})

test('a guessed target or a kind noun is checked before anything is written', async () => {
  await withTwoProjects(async ({ worker, cli }) => {
    // A typo'd title on a delete is shown first, even when the preview was switched off.
    const guessed = await cli.run(['node', 'delete', '--node', 'Blockr', '--dry-run', 'false'])
    expect(guessed.status).not.toBe(0)
    expect(await nodeById(worker, 'note-block')).toBeTruthy()
    const guessedNext = nextOf(guessed)
    expect(guessedNext).toEqual([
      'opencove node get --node note-block',
      'opencove node delete --node note-block --dry-run',
      'opencove tree',
    ])
    expect(guessedNext[0]).toBe('opencove node get --node note-block')
    expect(argv(guessedNext[1])).toEqual(['node', 'delete', '--node', 'note-block', '--dry-run'])
    expect(count(argv(guessedNext[1]), '--dry-run')).toBe(1)
    for (const line of guessedNext) {
      expect(argv(line), line).not.toContain('false')
    }

    // "note rename" on a task keeps the noun as --kind, and the kept kind is checked.
    const rename = await cli.run(['note', 'rename', 'Spec', 'Revised'])
    expect(rename.status).not.toBe(0)
    expect(nextOf(rename)[0]).toBe('opencove node update --node Spec --title Revised --kind note')
    const renamed = await cli.run(argv(nextOf(rename)[0]))
    expect(renamed.status).not.toBe(0)
    expect(renamed.error()).toMatchObject(KIND_REFUSAL('Spec', 'task'))
    expect((await nodeById(worker, 'task-spec'))?.title).toBe('Spec')

    const move = await cli.run(['note', 'move', 'Plan', '--to', 'Review'])
    expect(move.status).not.toBe(0)
    expect(nextOf(move)[0]).toBe('opencove node move --node Plan --to Review --kind note')
    const moved = await cli.run(argv(nextOf(move)[0]))
    expect(moved.status).not.toBe(0)
    expect(moved.error()).toMatchObject(KIND_REFUSAL('Plan', 'task'))
    expect((await nodeById(worker, 'task-plan'))?.spaceId).toBe(MAIN)

    const deleted = await cli.run(['node', 'delete', '--node', 'Spec', '--kind', 'note'])
    expect(deleted.status).not.toBe(0)
    expect(deleted.error()).toMatchObject(KIND_REFUSAL('Spec', 'task'))
    expect(await nodeById(worker, 'task-spec')).toBeTruthy()

    // Several notes and no --all: the suggestion adds --all and stays a preview.
    const several = await cli.run(['node', 'move', '--kind', 'note', '--root-canvas'])
    expect(several.status).not.toBe(0)
    expect(nextOf(several)).toEqual([
      'opencove node move --kind note --root-canvas --all --dry-run',
    ])

    // A set close spelled with an unknown verb keeps the terminal kind in every delete it offers.
    const close = await cli.run(['terminal', 'close', '--all', '--spawned-by', '@self'])
    expect(close.status).not.toBe(0)
    expect(nextOf(close)).toEqual([
      'opencove node delete --spawned-by "@self" --all --kind terminal --dry-run',
      'opencove node delete --spawned-by "@self" --all --kind terminal',
      'opencove terminal stop --help',
    ])
    for (const line of nextOf(close).filter(item => item.startsWith('opencove node delete'))) {
      expect(argv(line).join(' '), line).toContain('--kind terminal')
    }
  })
})

test('the Worker re-checks expectedKinds on node.delete and node.move', async () => {
  await withTwoProjects(async ({ worker }) => {
    const call = (operation: string, input: unknown) =>
      personCli(worker, ['api', 'call', operation, '--input', JSON.stringify(input)])

    const wrongDelete = await call('node.delete', { nodeId: 'task-spec', expectedKinds: ['note'] })
    expect(wrongDelete.status).not.toBe(0)
    expect(wrongDelete.error()).toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind' },
    })
    expect(await nodeById(worker, 'task-spec')).toBeTruthy()

    const wrongMove = await call('node.move', {
      nodeIds: ['note-block', 'task-plan'],
      to: { kind: 'root' },
      expectedKinds: ['note'],
    })
    expect(wrongMove.status).not.toBe(0)
    expect(wrongMove.error()).toMatchObject({
      code: 'node.unsupported_operation',
      details: { reason: 'unexpected_kind' },
    })
    expect((await nodeById(worker, 'note-block'))?.spaceId).toBe(MAIN)
    expect((await nodeById(worker, 'task-plan'))?.spaceId).toBe(MAIN)

    const rightDelete = await call('node.delete', { nodeId: 'task-spec', expectedKinds: ['task'] })
    expect(rightDelete.status, rightDelete.stderr).toBe(0)
    expect(await nodeById(worker, 'task-spec')).toBeUndefined()
  })
})

test('a destination keeps the project, --near is found in the destination, and the root canvas is a scope', async () => {
  await withTwoProjects(async ({ worker, agentId, cli }) => {
    // --space as a destination: the correction is --to, keeps --project, and is a preview.
    const beta = await personCli(worker, [
      'node',
      'move',
      '--project',
      'Beta',
      '--node',
      'Report',
      '--space',
      'Review',
    ])
    expect(beta.status).toBe(2)
    expect(beta.error().next).toEqual([
      'opencove node move --project Beta --node Report --to Review --dry-run',
    ])
    expect((await nodeById(worker, 'note-report', BETA))?.spaceId).toBeNull()

    // A set delete from a caller in Main selects Main's notes only.
    const notesIn = async (spaceId: string | null) =>
      (await nodesOf(worker))
        .filter(node => node.kind === 'note' && node.spaceId === spaceId)
        .map(node => node.id)
        .toSorted()
    const targets = (result: CliResult) =>
      (result.json().results as { target: string }[]).map(item => item.target).toSorted()
    const inMain = await cli.run(['node', 'delete', '--kind', 'note', '--all', '--dry-run'])
    expect(inMain.status, inMain.stderr).toBe(0)
    expect(targets(inMain)).toEqual(await notesIn(MAIN))

    // --near names a node in the destination, not in the Space the notes come from.
    const near = await cli.run([
      'node',
      'move',
      '--space',
      'Main',
      '--title',
      'Brief',
      '--all',
      '--to',
      'Review',
      '--near',
      'Anchor',
    ])
    expect(near.status, near.stderr).toBe(0)
    const review = await cli.run(['node', 'list', '--space', 'Review'])
    expect(review.status, review.stderr).toBe(0)
    const briefs = (review.json().nodes as { id: string; title: string }[])
      .filter(node => node.title === 'Brief')
      .map(node => node.id)
      .toSorted()
    expect(briefs).toEqual(['note-brief-main', 'note-brief-review'])

    // The same set delete from a caller on the root canvas selects root-canvas notes only.
    const loose = await personCli(worker, [
      'node',
      'create',
      'note',
      '--title',
      'Loose',
      '--root-canvas',
      '--project',
      projectId,
      '-q',
    ])
    expect(loose.status, loose.stderr).toBe(0)
    const looseId = loose.stdout.trim()
    const out = await personCli(worker, [
      'node',
      'move',
      '--node',
      agentId,
      '--root-canvas',
      '--project',
      projectId,
    ])
    expect(out.status, out.stderr).toBe(0)
    expect((await nodeById(worker, agentId))?.spaceId).toBeNull()
    const onRoot = await cli.run(['node', 'delete', '--kind', 'note', '--all', '--dry-run'])
    expect(onRoot.status, onRoot.stderr).toBe(0)
    expect(targets(onRoot)).toEqual(await notesIn(null))
    expect(targets(onRoot)).toContain(looseId)
    expect(onRoot.json().scope).toMatchObject({ space: null, rootCanvas: true })
    expect(await nodeById(worker, looseId)).toBeTruthy()
  })
})

test('a title that reads as an option stays a value', async () => {
  await withTwoProjects(async ({ worker, cli }) => {
    const made = await personCli(worker, [
      'node',
      'create',
      'note',
      '--title=--dry-run',
      '--space',
      REVIEW,
      '--project',
      projectId,
      '-q',
    ])
    expect(made.status, made.stderr).toBe(0)
    const id = made.stdout.trim()
    const before = (await nodesOf(worker)).length

    const refused = await cli.run([
      'node',
      'delete',
      '--kind',
      'note',
      '--title',
      '--dry-run',
      '--all',
    ])
    expect((await nodesOf(worker)).length).toBe(before)
    const line =
      'opencove node delete --kind note --title=--dry-run --all --project "@self" --dry-run'
    expect(nextOf(refused)).toContain(line)

    const preview = await cli.run(argv(line))
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ dryRun: true })
    expect((preview.json().results as { target: string }[]).map(item => item.target)).toEqual([id])
    expect(await nodeById(worker, id)).toBeTruthy()
    expect((await nodesOf(worker)).length).toBe(before)
  })
})

test('a copy keeps the label color, the pin and the session mode', async () => {
  await withTwoProjects(async ({ cli }) => {
    const colored = await cli.run(['node', 'update', '--node', 'Blocker', '--color', 'green'])
    expect(colored.status, colored.stderr).toBe(0)
    const copy = await cli.run(['node', 'copy', 'Blocker'])
    expect(copy.status, copy.stderr).toBe(0)
    const copyId = copy.json().node.id as string
    expect(copyId).not.toBe('note-block')
    expect(copy.json().node).toMatchObject({ labelColor: 'green' })
    const got = await cli.run(['node', 'get', '--node', copyId])
    expect(got.status, got.stderr).toBe(0)
    expect(got.json().node).toMatchObject({ labelColor: 'green' })

    const site = await cli.run([
      'node',
      'create',
      'website',
      '--url',
      'https://example.com',
      '--title',
      'Site',
      '--pinned',
      '--session-mode',
      'incognito',
      '-q',
    ])
    expect(site.status, site.stderr).toBe(0)
    const siteCopy = await cli.run(['node', 'copy', site.stdout.trim()])
    expect(siteCopy.status, siteCopy.stderr).toBe(0)
    const siteCopyId = siteCopy.json().node.id as string
    expect(siteCopyId).not.toBe(site.stdout.trim())
    const gotSite = await cli.run(['node', 'get', '--node', siteCopyId])
    expect(gotSite.status, gotSite.stderr).toBe(0)
    expect(gotSite.json().node.data).toMatchObject({ pinned: true, sessionMode: 'incognito' })
  })
})
