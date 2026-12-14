import { expect, test } from '@playwright/test'
import {
  MAIN,
  argvOfNext,
  listNodes,
  note,
  personCli,
  projectId,
  withAgentRequest,
  type CliResult,
} from './agent-requests.helpers'

test.setTimeout(120_000)

const targets = (result: CliResult) =>
  (result.json().results as { target: string }[]).map(row => row.target).toSorted()

test('"Delete the notes I created" stays in my own Space until the project is named', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const create = async (...args: string[]) => {
      const made = await cli.run(['node', 'create', 'note', ...args, '-q'])
      expect(made.status, made.stderr).toBe(0)
      return made.stdout.trim()
    }
    const here = await create('--title', 'Here', '--text', 'a')
    const there = await create('--space', 'Review', '--title', 'There', '--text', 'b')
    const filter = ['node', 'delete', '--kind', 'note', '--spawned-by', '@self', '--all']

    const plain = await cli.run(['node', 'delete', '--kind', 'note', '--all', '--dry-run'])
    expect(plain.status, plain.stderr).toBe(0)
    expect(targets(plain)).toEqual([here])

    // The creator filter narrows the same scope; it never reaches into another Space.
    const mine = await cli.run([...filter, '--dry-run'])
    expect(mine.status, mine.stderr).toBe(0)
    expect(mine.json()).toMatchObject({
      dryRun: true,
      changed: 1,
      elsewhere: 1,
      scope: { space: { id: MAIN } },
    })
    expect(targets(mine)).toEqual([here])

    // The match elsewhere is reached by naming the project, which next offers as a preview.
    const wider = (mine.json().next as string[]).find(command => command.includes('--project'))
    expect(wider, 'next offers the project-wide preview').toContain('--dry-run')
    expect(wider).toContain('--spawned-by')
    const wide = await cli.run(argvOfNext(wider!))
    expect(wide.status, wide.stderr).toBe(0)
    expect(wide.json()).toMatchObject({ dryRun: true, changed: 2, elsewhere: 0 })
    expect(targets(wide)).toEqual([here, there].toSorted())

    const deleted = await cli.run(filter)
    expect(deleted.status, deleted.stderr).toBe(0)
    expect(deleted.json()).toMatchObject({ dryRun: false, changed: 1 })
    const left = (await listNodes(worker)).map(node => node.id)
    expect(left).not.toContain(here)
    expect(left).toContain(there)
  })
})

test('a corrected command is still a preview when the refused one was', async () => {
  await withAgentRequest(
    { nodes: [note('note-alpha', 'Alpha', 800, 40, 'One')], mainNodeIds: ['note-alpha'] },
    async ({ worker, cli }) => {
      const spaceOf = async (id: string) =>
        (await listNodes(worker)).find(node => node.id === id)?.spaceId

      // --space read as the destination: the answer uses --to and keeps --dry-run.
      const wrong = await cli.run([
        'node',
        'move',
        '--kind',
        'note',
        '--all',
        '--space',
        'Review',
        '--dry-run',
      ])
      expect(wrong.status).toBe(2)
      const corrected = wrong.error().next[0] as string
      expect(corrected).toContain('--to Review')
      expect(corrected).toContain('--dry-run')
      const preview = await cli.run(argvOfNext(corrected))
      expect(preview.status, preview.stderr).toBe(0)
      expect(preview.json()).toMatchObject({ dryRun: true })
      expect(await spaceOf('note-alpha')).toBe(MAIN)

      // agent stop on a terminal: both ways on are previews as well, and the process lives.
      const made = await cli.run(['terminal', 'run', 'sleep 600', '--title', 'Server', '-q'])
      expect(made.status, made.stderr).toBe(0)
      const shell = made.stdout.trim()
      const notAgent = await cli.run(['agent', 'stop', '--node', shell, '--dry-run'])
      expect(notAgent.status).toBe(1)
      const next = notAgent.error().next as string[]
      expect(next).toHaveLength(2)
      for (const command of next) {
        expect(command).toContain('--dry-run')
        // eslint-disable-next-line no-await-in-loop -- Each offered command is tried in turn.
        const tried = await cli.run(argvOfNext(command))
        expect(tried.status, tried.stderr).toBe(0)
        expect(tried.json()).toMatchObject({ dryRun: true })
      }
      const state = await personCli(worker, ['terminal', 'get', '--node', shell])
      expect(JSON.parse(state.stdout)).toMatchObject({ state: 'running' })
    },
  )
})

test("a Collaborator's stop preview is refused like the stop itself", async () => {
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const stateOf = async (nodeId: string) =>
        JSON.parse((await personCli(worker, ['terminal', 'get', '--node', nodeId])).stdout).state
      const theirs = await worker.createTerminal(projectId, 'terminal', MAIN)
      await expect.poll(() => stateOf(theirs.nodeId)).toBe('running')

      const real = await cli.run(['terminal', 'stop', '--node', theirs.nodeId])
      expect(real.status, real.stderr).toBe(4)
      const preview = await cli.run(['terminal', 'stop', '--node', theirs.nodeId, '--dry-run'])
      expect(preview.status, preview.stdout).toBe(4)
      expect(preview.error()).toMatchObject({
        code: real.error().code,
        message: real.error().message,
      })

      // A terminal the agent started previews as a stop that would go through.
      const mine = (
        await cli.run(['terminal', 'run', 'sleep 600', '--title', 'Mine', '-q'])
      ).stdout.trim()
      const own = await cli.run(['terminal', 'stop', '--node', mine, '--dry-run'])
      expect(own.status, own.stderr).toBe(0)
      expect(own.json()).toMatchObject({ dryRun: true, changed: true })

      // The filter form answers the preview exactly as it answers the run.
      const filter = ['terminal', 'stop', '--state', 'running', '--all']
      const previewAll = await cli.run([...filter, '--dry-run'])
      const realAll = await cli.run(filter)
      expect(previewAll.status).toBe(realAll.status)
      expect(previewAll.status, 'the person’s terminal is refused in both').not.toBe(0)
      expect(await stateOf(theirs.nodeId)).toBe('running')
    },
  )
})
