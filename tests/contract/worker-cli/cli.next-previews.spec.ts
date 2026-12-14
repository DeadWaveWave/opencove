import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  MAIN,
  REVIEW,
  argvOfNext,
  listNodes,
  note,
  personCli,
  withAgentRequest,
  type CliResult,
} from './agent-requests.helpers'

test.setTimeout(120_000)

const task = (id: string, title: string, x: number) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x, y: 600 },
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

/** The `next` lines of an answer, wherever the answer put them. */
const nextOf = (result: CliResult): string[] =>
  (result.status === 0 ? result.json().next : result.error().next) ?? []

/** Commands that only read or explain; every other `next` line is a write. */
const readsOnly = (command: string) =>
  /^opencove \S+ (get|list|read|wait|search)\b/.test(command) || command.includes('--help')

const occurrences = (text: string, word: string) => text.split(word).length - 1

test('a correction for a preview is a preview, however the preview was spelled', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const made = await cli.run(['terminal', 'run', 'sleep 600', '--title', 'Shell', '-q'])
    expect(made.status, made.stderr).toBe(0)
    const shell = made.stdout.trim()

    for (const spelling of [['--dry-run=true'], ['--dry-run', 'true']]) {
      // eslint-disable-next-line no-await-in-loop -- Each spelling is tried in turn.
      const refused = await cli.run(['agent', 'stop', 'Shell', ...spelling])
      expect(refused.status, refused.stdout).not.toBe(0)
      const next = nextOf(refused)
      expect(next.length, refused.stderr).toBeGreaterThan(0)
      expect(next.some(command => command.startsWith('opencove terminal '))).toBe(true)
      for (const command of next.filter(line => !readsOnly(line))) {
        expect(occurrences(command, '--dry-run'), command).toBe(1)
        expect(command).not.toMatch(/--dry-run[= ](true|false)\b/)
      }
      // eslint-disable-next-line no-await-in-loop -- The first way on is tried for each spelling.
      const tried = await cli.run(argvOfNext(next[0]))
      expect(tried.status, tried.stderr).toBe(0)
      expect(tried.json()).toMatchObject({ dryRun: true })
    }
    const state = await personCli(worker, ['terminal', 'get', '--node', shell])
    expect(JSON.parse(state.stdout)).toMatchObject({ state: 'running' })
  })
})

test('a suggestion that widens the scope is always a preview', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const made = await cli.run(['node', 'create', 'note', '--title', 'Draft', '--text', 'a', '-q'])
    expect(made.status, made.stderr).toBe(0)
    const draft = made.stdout.trim()

    const narrow = await cli.run([
      'node',
      'delete',
      '--kind',
      'note',
      '--spawned-by',
      '@self',
      '--all',
      '--dry-run',
      'false',
      '--space',
      'Review',
    ])
    expect(nextOf(narrow), `${narrow.stdout}${narrow.stderr}`).toEqual([
      'opencove node delete --kind note --spawned-by "@self" --all --project "@self" --dry-run',
    ])
    const wide = await cli.run(argvOfNext(nextOf(narrow)[0]))
    expect(wide.status, wide.stderr).toBe(0)
    expect(wide.json()).toMatchObject({ dryRun: true })
    expect((await listNodes(worker)).map(node => node.id)).toContain(draft)
  })
})

test('a bulk move to the root canvas keeps its destination in the suggestion', async () => {
  await withAgentRequest(
    {
      nodes: [note('note-progress', 'Progress', 800, 40, 'p'), note('note-plan', 'Plan', 800, 300)],
      mainNodeIds: ['note-progress', 'note-plan'],
    },
    async ({ worker, cli }) => {
      const narrow = await cli.run([
        'node',
        'move',
        '--kind',
        'note',
        '--all',
        '--root-canvas',
        '--space',
        'Review',
        '--dry-run',
      ])
      expect(narrow.status, narrow.stderr).toBe(0)
      const next = nextOf(narrow)
      expect(next).toHaveLength(1)
      expect(next[0]).toContain('--root-canvas')
      expect(next[0]).toContain('--project "@self"')
      expect(occurrences(next[0], '--dry-run')).toBe(1)

      const wide = await cli.run(argvOfNext(next[0]))
      expect(wide.status, wide.stderr).toBe(0)
      expect(wide.json()).toMatchObject({ dryRun: true })
      const titles = (wide.json().nodes as { title: string; spaceId: string | null }[])
        .map(node => node.title)
        .toSorted()
      expect(titles).toEqual(['Plan', 'Progress'])
      const spaces = (await listNodes(worker))
        .filter(node => node.kind === 'note')
        .map(node => node.spaceId)
      expect(spaces).toEqual([MAIN, MAIN])
    },
  )
})

test('node move refuses a named node combined with a title filter', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40)], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const refused = await cli.run([
        'node',
        'move',
        '--node',
        'Progress',
        '--title',
        'Nope',
        '--to',
        'Review',
        '--dry-run',
      ])
      expect(refused.status, refused.stdout).toBe(2)
      expect(refused.error().message).toContain('Cannot use --node and --title together')
      const progress = (await listNodes(worker)).find(node => node.id === 'note-progress')
      expect(progress?.spaceId).toBe(MAIN)
    },
  )
})

test('a kind shortcut never deletes another kind', async () => {
  await withAgentRequest(
    {
      nodes: [task('task-login', 'Fix login', 900), note('note-old', 'Old notes', 800, 40)],
      mainNodeIds: ['task-login', 'note-old'],
    },
    async ({ worker, cli }) => {
      const ids = async () => (await listNodes(worker)).map(node => node.id)
      const shortcut = await cli.run(['note', 'rm', 'Fix login'])
      expect(shortcut.status, shortcut.stdout).not.toBe(0)
      const next = shortcut.error().next as string[]
      expect(next).toEqual([
        "opencove node delete --node 'Fix login' --kind note --dry-run",
        "opencove node delete --node 'Fix login' --kind note",
      ])
      for (const command of next) {
        // eslint-disable-next-line no-await-in-loop -- Each offered command is tried in turn.
        const tried = await cli.run(argvOfNext(command))
        expect(tried.status, tried.stdout).toBe(1)
        expect(tried.error().message).toContain(
          '"Fix login" is a task, not a note. Nothing was changed.',
        )
      }
      expect(await ids()).toContain('task-login')

      const deleted = await cli.run(['node', 'delete', '--node', 'Old notes', '--kind', 'note'])
      expect(deleted.status, deleted.stderr).toBe(0)
      expect(await ids()).not.toContain('note-old')
      expect(await ids()).toContain('task-login')
    },
  )
})

test('node copy keeps the label colour', async () => {
  await withAgentRequest({}, async ({ cli }) => {
    const made = await cli.run(['node', 'create', 'note', '--title', 'Green', '--text', 'g', '-q'])
    expect(made.status, made.stderr).toBe(0)
    const source = made.stdout.trim()
    const coloured = await cli.run(['node', 'update', '--node', source, '--color', 'green'])
    expect(coloured.status, coloured.stderr).toBe(0)

    const copy = await cli.run(['node', 'copy', '--node', source, '--to', 'Review'])
    expect(copy.status, copy.stderr).toBe(0)
    const copied = copy.json().node.id as string
    expect(copied).not.toBe(source)
    const read = await cli.run(['node', 'get', '--node', copied])
    expect(read.status, read.stderr).toBe(0)
    expect(read.json().node).toMatchObject({ spaceId: REVIEW, labelColor: 'green' })
  })
})

test('a refused preview of copying a terminal offers no real run', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const made = await cli.run(['terminal', 'run', 'sleep 600', '--title', 'Shell', '-q'])
    expect(made.status, made.stderr).toBe(0)
    const before = (await listNodes(worker)).length

    const refused = await cli.run([
      'node',
      'copy',
      '--node',
      'Shell',
      '--to',
      'Review',
      '--dry-run',
    ])
    expect(refused.status, refused.stdout).not.toBe(0)
    for (const command of (refused.error().next as string[] | undefined) ?? []) {
      expect(readsOnly(command) || command.includes('--dry-run'), command).toBe(true)
    }
    expect((await listNodes(worker)).length).toBe(before)
  })
})

test('a batch start with a provider that cannot wait gives each entry its own runnable command', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const entries = [
      { prompt: 'Read the diff', title: 'Reader 1' },
      { prompt: 'Check the tests', title: 'Reader 2' },
    ]
    await writeFile(join(worker.workspace, 'prompts.json'), JSON.stringify(entries))
    const before = (await listNodes(worker)).length

    const refused = await cli.run([
      'node',
      'create',
      'agent',
      '--provider',
      'pi',
      '--prompts-file',
      'prompts.json',
      '--wait',
    ])
    expect(refused.status).not.toBe(0)
    type Entry = { index: number; ok: boolean; error: { error: { code: string; next: string[] } } }
    const answered = refused.json() as unknown as Entry[]
    expect(answered).toHaveLength(2)
    for (const [index, entry] of answered.entries()) {
      expect(entry).toMatchObject({ index, ok: false })
      expect(entry.error.error.code).toBe('agent.wait_unsupported')
      const { prompt, title } = entries[index]
      expect(entry.error.error.next).toEqual([
        `opencove node create agent --provider pi --prompt '${prompt}' --title '${title}'`,
      ])
      for (const word of ['--wait', '--read', '--timeout', '--prompts-file']) {
        expect(entry.error.error.next[0]).not.toContain(word)
      }
    }
    expect((await listNodes(worker)).length).toBe(before)
  })
})
