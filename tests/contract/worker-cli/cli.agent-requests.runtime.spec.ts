import { expect, test } from '@playwright/test'
import {
  MAIN,
  listNodes,
  nodeByTitle,
  rect,
  startAgent,
  withAgentRequest,
  type CliCaller,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

const task = (id: string, title: string) => ({
  id,
  kind: 'task' as const,
  title,
  position: { x: 800, y: 300 },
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

const website = (id: string, title: string, url: string) => ({
  id,
  kind: 'website' as const,
  title,
  position: { x: 800, y: 600 },
  width: 400,
  height: 300,
  task: { text: '' },
  website: { url, pinned: false, sessionMode: 'shared', profileId: null },
})

const revisionOf = async (worker: WorkerFixture) =>
  (await worker.invoke<{ revision: number }>('sync.state', null, 'query')).revision

async function openTerminal(
  cli: CliCaller,
  title: string,
  command: string,
  options: { space?: string; wait?: boolean } = {},
) {
  const args = ['terminal', 'run', command, '--title', title, '-q']
  if (options.space) {
    args.push('--space', options.space)
  }
  if (options.wait) {
    args.push('--wait')
  }
  const result = await cli.run(args)
  // A terminal that exits non-zero still prints its ID; only a failure to start has no output.
  expect(result.stdout.trim(), result.stderr).not.toBe('')
  return result.stdout.trim()
}

async function ids(worker: WorkerFixture) {
  return (await listNodes(worker)).map(node => node.id)
}

test('"Close all the finished terminals" previews the Space, then deletes only those', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, agent, cli }) => {
    const doneA = await openTerminal(cli, 'Done A', 'exit 0', { wait: true })
    const doneB = await openTerminal(cli, 'Done B', 'exit 1', { wait: true })
    const busy = await openTerminal(cli, 'Busy', 'sleep 600')
    const doneElsewhere = await openTerminal(cli, 'Done elsewhere', 'exit 0', {
      space: 'Review',
      wait: true,
    })
    const revision = await revisionOf(worker)

    const preview = await cli.run([
      'node',
      'delete',
      '--kind',
      'terminal',
      '--state',
      'exited',
      '--all',
      '--dry-run',
    ])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({
      dryRun: true,
      changed: 2,
      failed: 0,
      elsewhere: 1,
      scope: { space: { id: MAIN } },
    })
    const previewed = (preview.json().results as { target: string }[]).map(row => row.target)
    expect(previewed.toSorted()).toEqual([doneA, doneB].toSorted())
    expect(await revisionOf(worker), 'a dry run writes nothing').toBe(revision)
    expect(await ids(worker)).toEqual(expect.arrayContaining([doneA, doneB, busy, doneElsewhere]))

    const wide = await cli.run([
      'node',
      'delete',
      '--kind',
      'terminal',
      '--state',
      'exited',
      '--all',
      '--project',
      '@self',
      '--dry-run',
    ])
    expect(wide.status, wide.stderr).toBe(0)
    expect(wide.json()).toMatchObject({ dryRun: true, changed: 3, elsewhere: 0 })
    expect((wide.json().results as { target: string }[]).map(row => row.target).toSorted()).toEqual(
      [doneA, doneB, doneElsewhere].toSorted(),
    )
    expect(await revisionOf(worker)).toBe(revision)

    const deleted = await cli.run([
      'node',
      'delete',
      '--kind',
      'terminal',
      '--state',
      'exited',
      '--all',
    ])
    expect(deleted.status, deleted.stderr).toBe(0)
    expect(deleted.json()).toMatchObject({ dryRun: false, changed: 2, failed: 0, elsewhere: 1 })
    const left = await ids(worker)
    expect(left).not.toContain(doneA)
    expect(left).not.toContain(doneB)
    expect(left).toEqual(expect.arrayContaining([busy, doneElsewhere, agent.nodeId]))

    const rest = await cli.run([
      'node',
      'delete',
      '--kind',
      'terminal',
      '--state',
      'exited',
      '--all',
      '--project',
      '@self',
    ])
    expect(rest.status, rest.stderr).toBe(0)
    expect(rest.json()).toMatchObject({ changed: 1 })
    expect(await ids(worker)).toEqual(expect.arrayContaining([busy, agent.nodeId]))
    expect(await ids(worker)).not.toContain(doneElsewhere)
  })
})

test('"Close everything in this Space" does not close the caller unless --including-self', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, agent, cli }) => {
    const busy = await openTerminal(cli, 'Busy', 'sleep 600')

    // Terminals only: the caller is an agent, so it is not part of the selection.
    const terminals = await cli.run(['node', 'delete', '--kind', 'terminal', '--all'])
    expect(terminals.status, terminals.stderr).toBe(0)
    expect(terminals.json()).toMatchObject({ changed: 1, failed: 0 })
    expect(await ids(worker)).not.toContain(busy)
    expect(await ids(worker)).toContain(agent.nodeId)

    // Agents: the selection contains the caller, so nothing is deleted and next adds the flag.
    const before = await revisionOf(worker)
    const agents = await cli.run(['node', 'delete', '--kind', 'agent', '--all'])
    expect(agents.status).toBe(2)
    expect(agents.error()).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'including_self_required', nodeId: agent.nodeId },
    })
    expect(agents.error().message).toContain('Nothing was changed.')
    expect(agents.error().next[0]).toContain('--including-self')
    expect(await ids(worker)).toContain(agent.nodeId)
    expect(await revisionOf(worker)).toBe(before)

    // The dry run says the same without failing.
    const preview = await cli.run(['node', 'delete', '--kind', 'agent', '--all', '--dry-run'])
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.json()).toMatchObject({ dryRun: true, requiresIncludingSelf: true })
    expect(await ids(worker)).toContain(agent.nodeId)
  })
})

test('"Start an agent on that task" runs it once; a second run is refused', async () => {
  await withAgentRequest(
    { nodes: [task('task-fix', 'Fix login')], mainNodeIds: ['task-fix'] },
    async ({ worker, cli }) => {
      const run = await cli.run(['task', 'run', '--task', 'Fix login', '--wait', '--read'])
      expect(run.status, run.stderr).toBe(0)
      expect(run.json()).toMatchObject({
        outcome: 'completed',
        reply: { message: expect.stringContaining('Fix login') },
        node: { kind: 'agent', spaceId: MAIN },
      })
      const agentId = run.json().node.id as string

      const state = async () =>
        (
          await worker.invoke<{ node: { data: Record<string, unknown> } }>(
            'node.get',
            { nodeId: 'task-fix' },
            'query',
          )
        ).node.data
      expect(await state()).toMatchObject({ status: 'doing', linkedAgentNodeId: agentId })

      const before = await revisionOf(worker)
      const nodesBefore = await ids(worker)
      const again = await cli.run(['task', 'run', '--task', 'task-fix'])
      expect(again.status).toBe(1)
      expect(again.error()).toMatchObject({
        code: 'task.already_claimed',
        details: { agentNodeId: agentId },
      })
      expect(again.error().message).toContain('Nothing was started.')
      expect(await revisionOf(worker)).toBe(before)
      expect(await ids(worker)).toEqual(nodesBefore)
      expect(await state()).toMatchObject({ status: 'doing', linkedAgentNodeId: agentId })
      // The refusal names commands that work as written.
      const next = await cli.run(
        (again.error().next[0] as string).replace(/^opencove /, '').split(' '),
      )
      expect(next.status, next.stderr).toBe(0)
    },
  )
})

test('a task run sends the requirement as it is when the run starts, on a first and on a later run', async () => {
  await withAgentRequest(
    { nodes: [task('task-fix', 'Fix login')], mainNodeIds: ['task-fix'] },
    async ({ cli }) => {
      const requirement = async (text: string) => {
        const updated = await cli.run([
          'task',
          'update',
          '--node',
          'task-fix',
          '--requirement',
          text,
        ])
        expect(updated.status, updated.stderr).toBe(0)
      }
      const run = async () => {
        const started = await cli.run(['task', 'run', '--task', 'task-fix', '--wait', '--read'])
        expect(started.status, started.stderr).toBe(0)
        return started.json() as { reply: { message: string }; node: { id: string } }
      }

      await requirement('Fix the sign-in page')
      const first = await run()
      expect(first.reply.message).toBe('Stub reply to: Fix the sign-in page')

      // The agent is closed, the requirement changes, the task runs again: the new agent gets
      // the requirement as it is now, never the one an earlier run was started with.
      const closed = await cli.run(['agent', 'stop', '--node', first.node.id])
      expect(closed.status, closed.stderr).toBe(0)
      await requirement('Fix the sign-up page')
      const second = await run()
      expect(second.node.id).not.toBe(first.node.id)
      expect(second.reply.message).toBe('Stub reply to: Fix the sign-up page')
    },
  )
})

test('"Open the docs page in the preview window" saves the address; no window means no reload', async () => {
  await withAgentRequest(
    {
      nodes: [website('site-docs', 'Preview', 'https://example.com/')],
      mainNodeIds: ['site-docs'],
    },
    async ({ worker, cli }) => {
      const urlOf = async () =>
        (
          await worker.invoke<{ node: { data: { url: string } } }>(
            'node.get',
            { nodeId: 'site-docs' },
            'query',
          )
        ).node.data.url

      const navigated = await cli.run([
        'website',
        'navigate',
        '--node',
        'Preview',
        'example.com/docs',
      ])
      expect(navigated.status, navigated.stderr).toBe(0)
      expect(navigated.json()).toMatchObject({
        changed: true,
        applied: 0,
        node: { id: 'site-docs', url: 'https://example.com/docs' },
        warnings: ['no_live_view'],
      })
      expect(await urlOf()).toBe('https://example.com/docs')

      const revision = await revisionOf(worker)
      const again = await cli.run(['website', 'navigate', '--node', 'Preview', 'example.com/docs'])
      expect(again.status, again.stderr).toBe(0)
      expect(again.json()).toMatchObject({ changed: false, applied: 0 })
      expect(await revisionOf(worker)).toBe(revision)

      const reload = await cli.run(['website', 'reload', '--node', 'Preview'])
      expect(reload.status).toBe(1)
      expect(reload.error().code).toBe('website.no_live_view')
      expect(reload.error().message).toContain('Nothing was changed.')
      expect(await urlOf()).toBe('https://example.com/docs')
      expect(await revisionOf(worker)).toBe(revision)
    },
  )
})

test('"Restart that agent" with no window connected changes nothing', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const reviewer = await startAgent(worker, {
      title: 'Reviewer',
      spaceId: MAIN,
      frame: rect(800, 40, 500, 400),
    })
    const revision = await revisionOf(worker)
    const restart = await cli.run(['agent', 'restart', '--node', 'Reviewer'])
    expect(restart.status).toBe(1)
    expect(restart.error().code).toBe('agent.restart_unavailable')
    expect(restart.error().message).toContain('Nothing was changed.')
    expect((await nodeByTitle(worker, 'Reviewer'))?.sessionId).toBe(reviewer.sessionId)
    expect(await revisionOf(worker)).toBe(revision)
  })
})
