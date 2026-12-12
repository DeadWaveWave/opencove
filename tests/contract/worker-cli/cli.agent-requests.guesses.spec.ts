import { expect, test } from '@playwright/test'
import {
  MAIN,
  argvOfNext,
  listNodes,
  listSpaces,
  note,
  persistedSettings,
  rect,
  startAgent,
  withAgentRequest,
  type CliCaller,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const task = (id: string, title: string, requirement: string) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x: 800, y: 300 },
  width: 300,
  height: 200,
  task: { requirement, status: 'todo', priority: 'medium', tags: [], linkedAgentNodeId: null },
})

/** Everything a guessed command could have touched: nodes, Spaces and settings. */
async function snapshot(worker: WorkerFixture) {
  return {
    nodes: await listNodes(worker),
    spaces: await listSpaces(worker),
    settings: await persistedSettings(worker),
  }
}

type Guess = {
  args: string[]
  /**
   * A guessed spelling of a read runs that read (`ran` names it) and says so; every other guess is
   * refused, and `then` is what its `next[0]` is expected to do when run as printed.
   */
  then: 'reads' | 'dry-run' | 'renames' | 'needs-window'
  ran?: string
}

const guesses: Guess[] = [
  { args: ['node', 'ls'], then: 'reads', ran: 'node list' },
  { args: ['space', 'ls'], then: 'reads', ran: 'space list' },
  { args: ['space', 'delete', '--space', 'Review'], then: 'dry-run' },
  { args: ['node', 'rename', '--node', 'Progress', '--title', 'New name'], then: 'renames' },
  { args: ['node', 'show', '--node', 'Progress'], then: 'reads', ran: 'node get' },
  { args: ['agent', 'reload', '--node', 'Reviewer'], then: 'needs-window' },
  { args: ['project', 'delete'], then: 'reads' },
  { args: ['settings', 'show'], then: 'reads', ran: 'settings list' },
  { args: ['plugin', 'ls'], then: 'reads', ran: 'plugin list' },
  // "api call" sends any operation: a guess never runs it, whatever it would send.
  { args: ['call', 'api', 'node.list'], then: 'reads' },
]

test('a guessed read runs and says so; every other guess answers with a next command that runs as written', async () => {
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40, 'Done')], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      await startAgent(worker, {
        title: 'Reviewer',
        spaceId: MAIN,
        frame: rect(1300, 40, 500, 400),
      })
      for (const guess of guesses) {
        const before = await snapshot(worker)
        // eslint-disable-next-line no-await-in-loop -- Each guess is checked against the state before it.
        const answer = await cli.run(guess.args)
        const label = guess.args.join(' ')
        if (guess.ran) {
          expect(answer.status, `${label}: ${answer.stderr}`).toBe(0)
          expect(answer.stderr).toContain(`Ran "opencove ${guess.ran}`)
          expect(answer.stderr).toContain(`there is no "${guess.args.slice(0, 2).join(' ')}"`)
          expect(answer.json(), label).toEqual(expect.any(Object))
          // eslint-disable-next-line no-await-in-loop
          expect(await snapshot(worker), `${label} must not change anything`).toEqual(before)
          continue
        }
        expect(answer.status, `${label}: ${answer.stderr}`).toBe(2)
        expect(answer.error().next, label).toEqual(expect.arrayContaining([expect.any(String)]))
        // eslint-disable-next-line no-await-in-loop
        expect(await snapshot(worker), `${label} must not change anything`).toEqual(before)

        // eslint-disable-next-line no-await-in-loop
        const next = await cli.run(argvOfNext(answer.error().next[0]))
        if (guess.then === 'needs-window') {
          // The restart is the right command; this Worker has no window to perform it.
          expect(next.status, `${label} -> ${next.stderr}`).toBe(1)
          expect(next.error().code).toBe('agent.restart_unavailable')
          expect(next.error().message).toContain('Nothing was changed.')
          // eslint-disable-next-line no-await-in-loop
          expect(await snapshot(worker)).toEqual(before)
          continue
        }
        expect(next.status, `${label} -> ${next.stderr}`).toBe(0)
        if (guess.then === 'dry-run') {
          expect(next.json()).toMatchObject({ dryRun: true })
        }
        // eslint-disable-next-line no-await-in-loop
        const after = await snapshot(worker)
        if (guess.then === 'renames') {
          expect(after.nodes.find(node => node.id === 'note-progress')?.title).toBe('New name')
        } else {
          expect(after, `${label} -> ${answer.error().next[0]} must not change anything`).toEqual(
            before,
          )
        }
        // Put the title back so the later guesses still find "Progress".
        if (guess.then === 'renames') {
          // eslint-disable-next-line no-await-in-loop
          const restored = await cli.run([
            'node',
            'update',
            '--node',
            'New name',
            '--title',
            'Progress',
          ])
          expect(restored.status, restored.stderr).toBe(0)
        }
      }
    },
  )
})

test('a guessed destructive verb is refused and changes nothing', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40, 'Done')], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const shell = await cli.run(['terminal', 'run', 'sleep 600', '--title', 'Shell T', '-q'])
      expect(shell.status, shell.stderr).toBe(0)
      const before = await snapshot(worker)
      for (const args of [
        ['node', 'rm', '--node', 'Progress'],
        ['terminal', 'kill', '--node', 'Shell T'],
      ]) {
        // eslint-disable-next-line no-await-in-loop
        const answer = await cli.run(args)
        expect(answer.status, args.join(' ')).toBe(2)
        expect(answer.error().message).toContain('Nothing was changed.')
        expect(answer.error().next.length).toBeGreaterThan(0)
        // eslint-disable-next-line no-await-in-loop
        expect(await snapshot(worker)).toEqual(before)
      }
    },
  )
})

async function createdIdIsUsable(
  cli: CliCaller,
  args: string[],
  followUp: (id: string) => string[],
) {
  const created = await cli.run(args)
  expect(created.status, `${args.join(' ')}: ${created.stderr}`).toBe(0)
  const id = created.stdout.trim()
  expect(id, 'only the ID is printed').toMatch(/^[\w-]+$/)
  const used = await cli.run(followUp(id))
  expect(used.status, `${followUp(id).join(' ')}: ${used.stderr}`).toBe(0)
  return id
}

test('--json equals -o json, and -q prints only the new ID that the next command accepts', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest(
    { nodes: [task('task-fix', 'Fix login', 'Fix the login flow')], mainNodeIds: ['task-fix'] },
    async ({ worker, cli }) => {
      const long = await cli.run(['node', 'get', '--node', 'Fix login', '--json'])
      const short = await cli.run(['node', 'get', '--node', 'Fix login', '-o', 'json'])
      expect(long.status, long.stderr).toBe(0)
      expect(long.stdout).toBe(short.stdout)
      expect(long.json().node).toMatchObject({ id: 'task-fix' })

      const spaceId = await createdIdIsUsable(
        cli,
        ['space', 'create', '--name', 'Scratch', '-q'],
        id => ['space', 'archive', '--space', id, '--dry-run'],
      )
      expect((await listSpaces(worker)).map(space => space.id)).toContain(spaceId)

      await createdIdIsUsable(cli, ['node', 'create', 'note', '--text', 'Hello', '-q'], id => [
        'node',
        'get',
        '--node',
        id,
      ])
      const terminalId = await createdIdIsUsable(
        cli,
        ['terminal', 'run', 'echo hi', '--wait', '-q'],
        id => ['terminal', 'read', '--node', id],
      )
      expect((await listNodes(worker)).find(node => node.id === terminalId)?.kind).toBe('terminal')
      await createdIdIsUsable(cli, ['task', 'run', '--task', 'task-fix', '-q'], id => [
        'agent',
        'get',
        '--node',
        id,
      ])

      // -q wins over --json.
      const both = await cli.run(['space', 'create', '--name', 'Other', '--json', '-q'])
      expect(both.status, both.stderr).toBe(0)
      expect(both.stdout.trim()).toMatch(/^[\w-]+$/)
    },
  )
})

test('a positional target works like the option; positional text is unaffected', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest(
    { nodes: [note('note-progress', 'Progress', 800, 40, 'Done')], mainNodeIds: ['note-progress'] },
    async ({ worker, cli }) => {
      const positional = await cli.run(['node', 'get', 'note-progress'])
      const option = await cli.run(['node', 'get', '--node', 'note-progress'])
      expect(positional.status, positional.stderr).toBe(0)
      expect(positional.stdout).toBe(option.stdout)

      const terminalId = (
        await cli.run(['terminal', 'run', 'echo hi', '--title', 'Greeter', '--wait', '-q'])
      ).stdout.trim()
      const read = await cli.run(['terminal', 'read', 'Greeter'])
      expect(read.status, read.stderr).toBe(0)
      expect(read.json()).toMatchObject({ nodeId: terminalId })
      // -o text is the JSON form's lines joined by newlines, nothing else.
      const text = await cli.run(['terminal', 'read', 'Greeter', '-o', 'text'])
      expect(text.status, text.stderr).toBe(0)
      const joined = (read.json() as { lines: string[] }).lines.join('\n')
      expect(text.stdout).toBe(!joined || joined.endsWith('\n') ? joined : `${joined}\n`)

      const revision = (await worker.invoke<{ revision: number }>('sync.state', null, 'query'))
        .revision
      const preview = await cli.run(['space', 'archive', 'Review', '--dry-run'])
      expect(preview.status, preview.stderr).toBe(0)
      expect(preview.json()).toMatchObject({ dryRun: true, name: 'Review' })
      expect((await listSpaces(worker)).map(space => space.name)).toContain('Review')
      expect(
        (await worker.invoke<{ revision: number }>('sync.state', null, 'query')).revision,
      ).toBe(revision)

      // The command's own positional text is not taken for a target.
      const echo = await cli.run(['terminal', 'run', 'echo hi', '--wait'])
      expect(echo.status, echo.stderr).toBe(0)
      expect(echo.json()).toMatchObject({ state: 'exited', command: 'echo hi' })
    },
  )
})
