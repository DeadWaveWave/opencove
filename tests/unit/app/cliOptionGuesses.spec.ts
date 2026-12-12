// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { unknownOptionError } from '../../../src/app/cli/core/optionGuesses'
import { CliError } from '../../../src/app/cli/core/errors'
import type { Command } from '../../../src/app/cli/core/command'
import type { CliIo } from '../../../src/app/cli/core/io'
import { identityFixture } from './cliIdentity.helpers'
import { parseCommand } from '../../../src/app/cli/core/args'
import { expectNextParses } from './cliCorrections.helpers'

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

it.each([
  // The filter is --state on nodes, agents and terminals and --status on tasks.
  [['task', 'list', '--state', 'todo'], '--status', 'opencove task list --status todo'],
  [['agent', 'list', '--status', 'waiting'], '--state', 'opencove agent list --state waiting'],
  // Words for a node's content carried over from other tools.
  [
    ['node', 'create', 'note', '--space', 'Main', '--content', 'Release steps'],
    '--text',
    "opencove node create note --space Main --text 'Release steps'",
  ],
  [
    ['node', 'create', 'task', '--space', 'Main', '--description', 'Ship it'],
    '--requirement',
    "opencove node create task --space Main --requirement 'Ship it'",
  ],
  [
    ['node', 'update', '--node', 'Progress', '--colour', 'red'],
    '--color',
    'opencove node update --node Progress --color red',
  ],
])('answers %j with the declared option and the corrected command', async (argv, option, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error().message).toContain(`use ${option}.`)
  expect(f.error().next).toEqual([next])
})

it('picks, among several near options, the one whose fixed values hold the value given', () => {
  const command = {
    path: ['sample', 'list'],
    summary: 'Sample',
    options: {
      state: { type: 'string', description: 'State', choices: ['running', 'exited'] },
      status: { type: 'string', description: 'Status', choices: ['todo', 'done'] },
    },
  } as unknown as Command
  const answer = (argv: string[]) => {
    try {
      unknownOptionError('--sta', argv, ['state', 'status'], command.path, command)
    } catch (error) {
      return error as CliError
    }
  }
  expect(answer(['sample', 'list', '--sta', 'todo'])).toMatchObject({
    message: 'Unknown option --sta for "opencove sample list": use --status.',
    next: ['opencove sample list --status todo'],
  })
  expect(answer(['sample', 'list', '--sta=exited'])).toMatchObject({
    next: ['opencove sample list --state=exited'],
  })
  // A value neither list holds: both are named, nothing is picked.
  expect(answer(['sample', 'list', '--sta', 'paused'])).toMatchObject({
    hint: 'Did you mean --state or --status? The next command lists its options.',
    next: ['opencove sample list --help'],
  })
})

it.each([
  [['task', 'claim', 'Fix login', '--dry-run'], 'task claim'],
  [['note', 'append', 'Progress', 'Done', '--dry-run=true'], 'note append'],
])(
  'answers --dry-run on %j, which has none, with the fact and sends nothing',
  async (argv, path) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(2)
    expect(f.io.fetch).not.toHaveBeenCalled()
    // The answer names no class of commands: help dry-run is the list, generated from them.
    expect(f.error().message).toBe(`"opencove ${path}" has no dry run. Nothing was sent.`)
    expect(f.error().next).toEqual(['opencove help dry-run'])
  },
)

it('help options says which commands take --dry-run', async () => {
  const f = fixture()
  let out = ''
  f.io.stdout.write = s => void (out += s)
  expect(await run(['help', 'options'], f.io)).toBe(0)
  expect(out).toContain(
    'Dry run: a command takes --dry-run only where its help lists it (help dry-run).',
  )
})

it.each(['--label', '--label-color', '--colour'])(
  '%s names --color with the corrected command on every command that has --color',
  async flag => {
    const { commands } = await import('../../../src/app/cli/commands')
    const withColor = commands.filter(c => c.options?.color && !c.options[flag.slice(2)])
    expect(withColor.length).toBeGreaterThan(3)
    expect(withColor.map(c => c.path.join(' '))).toContain('task update')
    for (const command of withColor) {
      // The command's required options, so the corrected next is complete and parses.
      const words = await withRequiredOptions(command, ['--color', 'red'])
      const f = identityFixture()
      expect(await run([...words, flag, 'red'], f.io), command.path.join(' ')).toBe(2)
      const error = f.error()
      expect(error.message, command.path.join(' ')).toContain('use --color')
      expect(error.next, command.path.join(' ')).toEqual([
        `opencove ${words.join(' ')} --color red`,
      ])
      await expectNextParses(error.next)
    }
  },
)

/** The command's path and each option a parse says is missing (`--space Main`). */
async function withRequiredOptions(command: Command, tail: string[]): Promise<string[]> {
  const words = [...command.path]
  for (let round = 0; round < 3; round++) {
    try {
      await parseCommand([...words, ...tail], command, { env: {} } as CliIo)
      break
    } catch (error) {
      const missing = /^Missing required option (--[\w-]+)/.exec(String((error as Error).message))
      if (!missing) {
        break
      }
      words.push(missing[1], 'Main')
    }
  }
  return words
}
