// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { guessMayRun } from '../../../src/app/cli/core/commandResolution'
import type { CliIo } from '../../../src/app/cli/core/io'

function fixture() {
  let stderr = ''
  const io: CliIo = {
    stdout: { write: () => undefined },
    stderr: { write: s => void (stderr += s) },
    env: {},
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => 'text'),
    readStdinText: vi.fn(async () => 'text'),
  }
  return {
    io,
    stderr: () => stderr,
    error: () =>
      JSON.parse(stderr.trim().split('\n').at(-1)!).error as { message: string; next?: string[] },
  }
}

/**
 * Every command a guessed spelling may run. A command joins this list only by sending one query
 * operation or by declaring `readOnly`; adding a row here is the review that it changes nothing,
 * types nothing and prompts nobody.
 */
const GUESS_MAY_RUN = [
  'activity list',
  'agent delivery',
  'agent get',
  'agent list',
  'agent read',
  'agent wait',
  'api ops',
  'api schema',
  'context',
  'endpoint list',
  'endpoint ping',
  'fs ls',
  'fs read',
  'fs stat',
  'mount list',
  'mount resolve',
  'node get',
  'node list',
  'note get',
  'note list',
  'ping',
  'plugin commands',
  'plugin details',
  'plugin discover',
  'plugin get',
  'plugin guide',
  'plugin list',
  'plugin logs',
  'plugin prefs get',
  'plugin prefs list',
  'plugin skill',
  'plugin source',
  'plugin windows',
  'project get',
  'project list',
  'runtime inspect',
  'runtime verify',
  'search',
  'session final',
  'session get',
  'settings get',
  'settings list',
  'skill',
  'space get',
  'space list',
  'status',
  'task get',
  'task list',
  'terminal get',
  'terminal list',
  'terminal read',
  'terminal restart',
  'terminal wait',
  'tree',
  'website get',
  'website list',
  'whoami',
  'worker status',
  'worktree list',
]

it('runs a guess only as a command that provably reads', () => {
  expect(
    commands
      .filter(guessMayRun)
      .map(command => command.path.join(' '))
      .sort(),
  ).toEqual(GUESS_MAY_RUN)
})

it.each([
  [['call', 'api', 'node.delete', '--input', '{"nodeId":"node-123"}']],
  [['apis', 'call', 'agent.prompt', '--input', '{"nodeId":"node-123","text":"hi"}']],
  [['call', 'api', 'node.get', '--input', '{"nodeId":"node-123"}']],
])('never runs "api call" from the guess %j: it sends any operation', async argv => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.stderr()).not.toContain('Ran "opencove')
  expect(f.error().message).toContain('is not a command')
})

it('keeps a command with no operation out unless it declares that it only reads', () => {
  for (const command of commands.filter(guessMayRun)) {
    expect(
      command.operation !== undefined || command.readOnly === true,
      command.path.join(' '),
    ).toBe(true)
    expect(command.mutation, command.path.join(' ')).not.toBe(true)
  }
  expect(guessMayRun(commands.find(command => command.path.join(' ') === 'api call')!)).toBe(false)
})
