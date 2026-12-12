import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { listNodes, listSpaces, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

const git = (directory: string, ...args: string[]) =>
  promisify(execFile)('git', ['-C', directory, ...args]).then(result => result.stdout.trim())

test('"Start an agent in a new worktree off my branch and tell me when it is done" takes three commands', async () => {
  await withAgentRequest({ git: true }, async ({ worker, cli }) => {
    const created = await cli.run(['space', 'create', '--name', 'Review work', '--fields', 'id'])
    expect(created.status, created.stderr).toBe(0)
    const spaceId = created.json().id as string

    const worktree = await cli.run([
      'worktree',
      'create',
      '--space',
      spaceId,
      '--base',
      'feature/login',
    ])
    expect(worktree.status, worktree.stderr).toBe(0)

    const agent = await cli.run(
      [
        'node',
        'create',
        'agent',
        '--space',
        spaceId,
        '--prompt-file',
        '-',
        '--wait',
        '--read',
        '--timeout',
        '60s',
      ],
      { stdin: 'Review the login branch.\n' },
    )
    expect(agent.status, agent.stderr).toBe(0)
    expect(agent.json()).toMatchObject({
      outcome: 'completed',
      reply: { message: expect.stringContaining('Review the login branch.') },
    })

    // The Space now lives in its own worktree, on a new branch that starts at feature/login.
    const space = (await listSpaces(worker)).find(candidate => candidate.id === spaceId)!
    expect(space.directoryPath).not.toBe(worker.workspace)
    const branch = await git(space.directoryPath!, 'rev-parse', '--abbrev-ref', 'HEAD')
    expect(branch).not.toBe('main')
    expect(await git(space.directoryPath!, 'rev-parse', 'HEAD')).toBe(
      await git(worker.workspace, 'rev-parse', 'feature/login'),
    )
    expect(await git(worker.workspace, 'worktree', 'list', '--porcelain')).toContain(
      `branch refs/heads/${branch}`,
    )
    const agents = (await listNodes(worker)).filter(
      node => node.kind === 'agent' && node.spaceId === spaceId,
    )
    expect(agents).toHaveLength(1)
  })
})

test('"What is Builder doing? Show its last reply" takes two commands', async () => {
  await withAgentRequest({ agentPrompt: 'Review the plan' }, async ({ cli }) => {
    await expect
      .poll(async () => (await cli.run(['agent', 'get', '--node', 'Builder'])).json().state, {
        timeout: 30_000,
      })
      .toBe('idle')
    const state = await cli.run(['agent', 'get', '--node', 'Builder'])
    expect(state.status, state.stderr).toBe(0)
    expect(state.json()).toMatchObject({ state: 'idle' })
    const reply = await cli.run(['agent', 'read', '--node', 'Builder'])
    expect(reply.status, reply.stderr).toBe(0)
    expect(reply.stdout).toContain('Stub reply to: Review the plan')
  })
})

test('-q prints only the created ID for space create and terminal run', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker, cli }) => {
    const space = await cli.run(['space', 'create', '--name', 'Scratch', '-q'])
    expect(space.status, space.stderr).toBe(0)
    expect((await listSpaces(worker)).map(candidate => candidate.id)).toContain(space.stdout.trim())
    const terminal = await cli.run(['terminal', 'run', 'echo ok', '--wait', '-q'])
    expect(terminal.status, terminal.stderr).toBe(0)
    expect((await listNodes(worker)).map(node => node.id)).toContain(terminal.stdout.trim())
  })
})
