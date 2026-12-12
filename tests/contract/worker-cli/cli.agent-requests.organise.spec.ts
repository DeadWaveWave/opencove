import { expect, test } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { delimiter, join, resolve } from 'node:path'
import {
  MAIN,
  REVIEW,
  listNodes,
  listSpaces,
  note,
  persistedSettings,
  personCli,
  rect,
  withAgentRequest,
  type RequestWorkspace,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const reviewTask = {
  id: 'task-redirect',
  kind: 'task' as const,
  title: 'Redirect',
  position: { x: 2440, y: 300 },
  width: 300,
  height: 200,
  task: {
    requirement: 'Fix the login redirect',
    status: 'todo',
    priority: 'medium',
    tags: [],
    linkedAgentNodeId: null,
  },
}

/** Main holds three notes; Review (right of it) holds a note and a task; "Right" is Review's neighbour. */
const workspace: RequestWorkspace = {
  nodes: [
    note('note-flow', 'Flow', 800, 40, 'Idea: simplify the login flow'),
    note('note-beta', 'Beta', 800, 300, 'Second thought'),
    note('note-gamma', 'Gamma', 800, 560, 'Third thought'),
    note('note-review', 'Checklist', 2440, 40, 'Check the login page copy'),
    reviewTask,
  ],
  mainNodeIds: ['note-flow', 'note-beta', 'note-gamma'],
  reviewNodeIds: ['note-review', 'task-redirect'],
  extraSpaces: [
    {
      id: 'request-right',
      name: 'Right',
      directoryPath: '/tmp',
      nodeIds: [],
      rect: rect(3500, 0, 600, 800),
    },
  ],
}

const revisionOf = async (worker: WorkerFixture) =>
  (await worker.invoke<{ revision: number }>('sync.state', null, 'query')).revision

const nodeById = async (worker: WorkerFixture, id: string) =>
  (await listNodes(worker)).find(node => node.id === id)

test('"What did we say about the login flow?" finds notes and tasks by their words, naming the Space', async () => {
  await withAgentRequest(workspace, async ({ cli }) => {
    const found = await cli.run(['search', 'login'])
    expect(found.status, found.stderr).toBe(0)
    const matches = found.json().matches as {
      id: string
      kind: string
      spaceId: string
      spaceName: string
    }[]
    expect(found.json()).toMatchObject({ total: 3, truncated: false })
    expect(matches.map(match => match.id).toSorted()).toEqual(
      ['note-flow', 'note-review', 'task-redirect'].toSorted(),
    )
    const byId = Object.fromEntries(matches.map(match => [match.id, match]))
    expect(byId['note-flow']).toMatchObject({ kind: 'note', spaceId: MAIN, spaceName: 'Main' })
    expect(byId['note-review']).toMatchObject({
      kind: 'note',
      spaceId: REVIEW,
      spaceName: 'Review',
    })
    expect(byId['task-redirect']).toMatchObject({ kind: 'task', spaceName: 'Review' })

    const none = await cli.run(['search', 'unrelated-word'])
    expect(none.status, none.stderr).toBe(0)
    expect(none.json()).toMatchObject({ matches: [], total: 0 })
  })
})

test('"Turn that note into a task" keeps the node, and repeating it changes nothing', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const revision = await revisionOf(worker)
    const preview = await cli.run(['node', 'convert', 'Beta', '--kind', 'task', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ changed: true, dryRun: true, node: { id: 'note-beta' } })
    expect(await revisionOf(worker), 'a dry run writes nothing').toBe(revision)
    expect((await nodeById(worker, 'note-beta'))?.kind).toBe('note')

    const converted = await cli.run(['node', 'convert', 'Flow', '--kind', 'task'])
    expect(converted.status, converted.stderr).toBe(0)
    expect(converted.json()).toMatchObject({
      changed: true,
      from: 'note',
      node: { id: 'note-flow' },
    })
    const detail = await cli.run(['node', 'get', '--node', 'note-flow'])
    expect(detail.json().node).toMatchObject({
      id: 'note-flow',
      kind: 'task',
      spaceId: MAIN,
      data: { kind: 'task', requirement: 'Idea: simplify the login flow' },
    })

    const afterConvert = await revisionOf(worker)
    const again = await cli.run(['node', 'convert', 'note-flow', '--kind', 'task'])
    expect(again.status, again.stderr).toBe(0)
    expect(again.json()).toMatchObject({ changed: false })
    expect(await revisionOf(worker)).toBe(afterConvert)
  })
})

test('"Make the Review Space wider" reports from/to, refuses a width that hits its neighbour', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const before = await listSpaces(worker)
    const review = before.find(space => space.id === REVIEW)!.rect!

    // Too wide: Review would run into the Space on its right.
    const refused = await cli.run(['space', 'update', 'Review', '--width', '1200'])
    expect(refused.status).toBe(1)
    expect(refused.error().code).toBe('layout.would_overlap')
    expect(refused.error().message).toContain('Nothing was changed.')
    expect(await listSpaces(worker)).toEqual(before)

    const preview = await cli.run(['space', 'update', 'Review', '--width', '1050', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({
      changed: true,
      dryRun: true,
      from: review,
      to: { width: 1050 },
    })
    expect(await listSpaces(worker), 'a dry run writes nothing').toEqual(before)

    const widened = await cli.run(['space', 'update', 'Review', '--width', '1050'])
    expect(widened.status, widened.stderr).toBe(0)
    expect(widened.json()).toMatchObject({ changed: true, from: review, to: { width: 1050 } })
    const after = await listSpaces(worker)
    expect(after.find(space => space.id === REVIEW)!.rect).toMatchObject({ width: 1050 })
    expect(after.find(space => space.id === MAIN)!.rect).toEqual(
      before.find(space => space.id === MAIN)!.rect,
    )
    expect(after.find(space => space.id === REVIEW)!.nodeIds).toEqual(
      before.find(space => space.id === REVIEW)!.nodeIds,
    )

    // Nothing left to do: the same width again is not a change.
    const same = await cli.run(['space', 'update', 'Review', '--width', '1050'])
    expect(same.status, same.stderr).toBe(0)
    expect(same.json()).toMatchObject({ changed: false })
  })
})

test('"Group these three notes into a new Space called Research" moves only those three', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const grouped = ['note-flow', 'note-beta', 'note-gamma']
    const before = await listNodes(worker)
    const created = await cli.run([
      'space',
      'create',
      '--name',
      'Research',
      ...grouped.flatMap(id => ['--move', id]),
    ])
    expect(created.status, created.stderr).toBe(0)
    expect((created.json().movedNodeIds as string[]).toSorted()).toEqual(grouped.toSorted())

    const spaces = await listSpaces(worker)
    const research = spaces.find(space => space.name === 'Research')!
    expect(research.id).toBe(created.json().id)
    expect(research.nodeIds.toSorted()).toEqual(grouped.toSorted())
    const after = await listNodes(worker)
    for (const node of after.filter(candidate => !grouped.includes(candidate.id))) {
      const original = before.find(candidate => candidate.id === node.id)!
      expect(node.spaceId, `${node.title} stays in its Space`).toBe(original.spaceId)
      expect(node.frame, `${node.title} stays where it was`).toEqual(original.frame)
    }
    expect(
      after
        .filter(node => node.spaceId === research.id)
        .map(node => node.id)
        .toSorted(),
    ).toEqual(grouped.toSorted())
    expect(spaces.find(space => space.id === REVIEW)!.nodeIds.toSorted()).toEqual(
      ['note-review', 'task-redirect'].toSorted(),
    )
  })
})

test('"Which setting changes the terminal font?" ranks it first; --dry-run writes nothing', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const found = await cli.run(['settings', 'list', 'terminal', 'font'])
    expect(found.status, found.stderr).toBe(0)
    const settings = found.json().settings as { key: string; access: string }[]
    expect(settings[0]).toMatchObject({ key: 'terminalFontSize', access: 'write' })

    const before = await persistedSettings(worker)
    const revision = await revisionOf(worker)
    const preview = await cli.run(['settings', 'set', 'terminalFontSize', '15', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({
      key: 'terminalFontSize',
      changed: true,
      dryRun: true,
      value: 15,
      previous: before.terminalFontSize,
    })
    expect(await persistedSettings(worker)).toEqual(before)
    expect(await revisionOf(worker)).toBe(revision)
  })
})

test('"What have you changed in the last ten minutes?" lists the writes by name, and the refused one', async () => {
  await withAgentRequest(workspace, async ({ worker, cli }) => {
    const widened = await cli.run(['space', 'update', 'Review', '--width', '1050'])
    expect(widened.status, widened.stderr).toBe(0)
    const font = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
    expect(font.status, font.stderr).toBe(0)

    const lowered = await personCli(worker, [
      'settings',
      'set',
      'agentControlLevel',
      'collaborator',
    ])
    expect(lowered.status, lowered.stderr).toBe(0)
    const refused = await cli.run(['settings', 'set', 'terminalFontSize', '16'])
    expect(refused.status).toBe(4)

    const activity = await cli.run(['activity', 'list', '--since', '10m'])
    expect(activity.status, activity.stderr).toBe(0)
    const entries = activity.json().entries as {
      operationId: string
      decision: string
      dryRun?: boolean
      target: Record<string, unknown>
    }[]
    expect(entries.find(entry => entry.operationId === 'space.update')).toMatchObject({
      decision: 'allowed',
      target: { spaceId: REVIEW, name: 'Review' },
    })
    expect(
      entries.filter(entry => entry.operationId === 'settings.set').map(entry => entry.decision),
    ).toEqual(['denied', 'allowed'])
    expect(
      entries.find(entry => entry.operationId === 'settings.set' && entry.decision === 'denied'),
    ).toMatchObject({ target: { key: 'terminalFontSize' } })

    const denied = await cli.run(['activity', 'list', '--since', '10m', '--decision', 'denied'])
    expect(denied.status, denied.stderr).toBe(0)
    expect((denied.json().entries as { decision: string }[]).map(entry => entry.decision)).toEqual([
      'denied',
    ])
  })
})

test('"List the notes" answers for this Space and counts the ones elsewhere', async () => {
  await withAgentRequest(workspace, async ({ cli }) => {
    const here = await cli.run(['node', 'list', '--kind', 'note'])
    expect(here.status, here.stderr).toBe(0)
    expect(here.json()).toMatchObject({
      scope: { space: { id: MAIN, name: 'Main' } },
      elsewhere: 1,
    })
    expect((here.json().nodes as { id: string }[]).map(node => node.id).toSorted()).toEqual(
      ['note-beta', 'note-flow', 'note-gamma'].toSorted(),
    )

    const all = await cli.run(['node', 'list', '--kind', 'note', '--project', '@self'])
    expect(all.status, all.stderr).toBe(0)
    expect(all.json()).toMatchObject({ elsewhere: 0 })
    expect((all.json().nodes as { id: string }[]).map(node => node.id).toSorted()).toEqual(
      ['note-beta', 'note-flow', 'note-gamma', 'note-review'].toSorted(),
    )
  })
})

/** Runs a `next` command as written in `sh`, with `opencove` on PATH as the built CLI. */
async function runInShell(worker: WorkerFixture, nodeId: string, command: string) {
  const grant = JSON.parse(
    await readFile(join(worker.root, `${nodeId}.grant.json`), 'utf8'),
  ) as Record<string, string>
  const shim = join(worker.root, 'opencove')
  await writeFile(
    shim,
    `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(resolve('out/cli/opencove.mjs'))} "$@"\n`,
  )
  await chmod(shim, 0o755)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCOVE_')),
  )
  return spawnSync('sh', ['-c', command], {
    cwd: worker.workspace,
    env: {
      ...env,
      ...grant,
      OPENCOVE_SHELL: 'posix',
      PATH: `${worker.root}${delimiter}${process.env.PATH}`,
    },
    encoding: 'utf8',
  })
}

test('a next command for a node titled "it\'s $(id)" runs as written in sh and acts on that node', async () => {
  const quoted = {
    ...reviewTask,
    id: 'task-quoted',
    title: "it's $(id)",
    position: { x: 800, y: 40 },
  }
  await withAgentRequest(
    { nodes: [quoted], mainNodeIds: ['task-quoted'] },
    async ({ worker, agent, cli }) => {
      // Built by the CLI from the caller's words: the did-you-mean of a misspelt option.
      const misspelt = await cli.run(['node', 'update', "it's $(id)", '--titel', "it's $(id) v2"])
      expect(misspelt.status).toBe(2)
      const corrected = misspelt.error().next[0] as string
      const ran = await runInShell(worker, agent.nodeId, corrected)
      expect(ran.status, ran.stderr).toBe(0)
      expect(JSON.parse(ran.stdout)).toMatchObject({ changed: true })
      expect((await nodeById(worker, 'task-quoted'))?.title).toBe("it's $(id) v2")

      // Built by the Worker: converting a task again with another title is refused.
      const again = await cli.run([
        'node',
        'convert',
        'task-quoted',
        '--kind',
        'task',
        '--title',
        "it's `id` v3",
      ])
      expect(again.status).toBe(2)
      const update = again.error().next[0] as string
      expect(update).toContain('task-quoted')
      const applied = await runInShell(worker, agent.nodeId, update)
      expect(applied.status, applied.stderr).toBe(0)
      expect((await nodeById(worker, 'task-quoted'))?.title).toBe("it's `id` v3")
    },
  )
})
