// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import { CliError } from '../../../src/app/cli/core/errors'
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
    error: () => JSON.parse(stderr).error as { message: string; hint?: string; next?: string[] },
  }
}

async function outcome(argv: string[]) {
  const command = resolveCommandPath(commands, argv)!
  try {
    const parsed = await parseCommand(argv, command, fixture().io)
    return { options: parsed.options, positionals: parsed.positionals }
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error
    }
    return { error: error.message }
  }
}

const kindNouns = ['task', 'note', 'agent', 'terminal', 'website']

/** Every kind-noun command that acts on one node, with each spelling of its target. */
const table = commands.flatMap(command => {
  const noun = command.path[0]
  const options = command.options ?? {}
  const target = [noun, 'node'].find(name => options[name]?.selector)
  if (!kindNouns.includes(noun) || !target) {
    return []
  }
  return ['node', noun].map(spelling => ({
    path: command.path.join(' '),
    command,
    target,
    spelling,
  }))
})

it('covers the verbs the guides teach under both names', () => {
  const paths = table.map(row => `${row.path} --${row.spelling}`)
  for (const expected of [
    'task done --task',
    'task get --task',
    'task run --node',
    'task claim --node',
    'agent stop --agent',
    'terminal read --terminal',
    'note append --note',
    'website reload --website',
  ]) {
    expect(paths).toContain(expected)
  }
})

it.each(table)('$path --$spelling names the target option --$target', async row => {
  const { command, target, spelling } = row
  const rest = [
    ...(command.positionals ?? []).map(() => 'sample'),
    ...Object.entries(command.options ?? {}).flatMap(([key, spec]) =>
      key === target || !spec.required
        ? []
        : [`--${key}`, Array.isArray(spec.choices) ? spec.choices[0] : 'sample'],
    ),
  ]
  const expected = await outcome([...command.path, ...rest, `--${target}`, 'Progress'])
  expect(expected).not.toHaveProperty('error')
  expect(await outcome([...command.path, ...rest, `--${spelling}`, 'Progress'])).toEqual(expected)
  expect(await outcome([...command.path, ...rest, `--${spelling}=Progress`])).toEqual(expected)
})

it('keeps a declared option its own meaning', async () => {
  const claimed = await outcome(['task', 'claim', '--node', 'Progress', '--agent', 'Lead'])
  expect(claimed.options).toMatchObject({ task: 'Progress', agent: 'Lead' })
  expect(claimed.options).not.toHaveProperty('node')
})

it('runs the same target given under both names once', async () => {
  expect(await outcome(['task', 'done', '--task', 'Progress', '--node', 'Progress'])).toEqual(
    await outcome(['task', 'done', '--node', 'Progress']),
  )
  expect(
    await outcome(['agent', 'stop', '--agent', 'Lead', '--node', 'Lead', '--dry-run']),
  ).toEqual(await outcome(['agent', 'stop', '--node', 'Lead', '--dry-run']))
})

it('refuses two different targets under the two names, naming both', async () => {
  const f = fixture()
  expect(await run(['task', 'done', '--task', 'Progress', '--node', 'Review'], f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error()).toMatchObject({
    message:
      '--task and --node both name the target of "opencove task done" but differ: Progress, Review. Nothing was changed.',
    next: ['opencove task done --task Progress', 'opencove task done --node Review'],
  })
})

it.each([
  [['node', 'delete', '--task', 'X'], 'opencove node delete --node X'],
  [['node', 'get', '--note', 'X'], 'opencove node get --node X'],
  [
    ['node', 'update', '--agent', 'X', '--color', 'red'],
    'opencove node update --node X --color red',
  ],
  [
    ['node', 'move', '--terminal', 'X', '--root-canvas'],
    'opencove node move --node X --root-canvas',
  ],
  [['node', 'get', '--website', 'X'], 'opencove node get --node X'],
  [['space', 'get', '--id', 'X'], 'opencove space get --space X'],
])('corrects a kind-named option elsewhere: %j', async (argv, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().next).toEqual([next])
})
