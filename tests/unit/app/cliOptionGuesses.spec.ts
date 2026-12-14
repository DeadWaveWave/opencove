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

it.each([
  // An output form written as a flag of its own is a value of -o.
  [['note', 'get', 'Progress', '--text'], '--text', 'opencove note get Progress -o text'],
  [['note', 'get', '--plain', 'Progress'], '--plain', 'opencove note get -o text Progress'],
  [['note', 'get', 'Progress', '--raw'], '--raw', 'opencove note get Progress -o text'],
  // --table is two letters from --title and means neither.
  [['node', 'list', '--table'], '--table', 'opencove node list -o table'],
  [
    ['node', 'list', '--kind', 'note', '--table', '--space', 'Main'],
    '--table',
    'opencove node list --kind note -o table --space Main',
  ],
])('answers %j with the -o form and the corrected command', async (argv, flag, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error()).toEqual({
    code: 'cli.usage',
    retryable: false,
    message: `Unknown option ${flag} for "opencove ${argv.slice(0, 2).join(' ')}": use -o ${flag === '--table' ? 'table' : 'text'}.`,
    hint: 'The next command uses it.',
    next: [next],
  })
  await expectNextParses(f.error().next!)
})

it('leaves an output form flag to the usual answer where it cannot be the -o form', async () => {
  // The command has no such form, so nothing says -o would work.
  const none = fixture()
  expect(await run(['node', 'list', '--text'], none.io)).toBe(2)
  expect(none.error()).toMatchObject({
    message: 'Unknown option --text for "opencove node list".',
    next: ['opencove node list --help'],
  })
  // Beside an -o of the caller's own, the form is named and the caller chooses.
  const both = fixture()
  expect(await run(['node', 'list', '-o', 'json', '--table'], both.io)).toBe(2)
  expect(both.error()).toMatchObject({
    message: 'Unknown option --table for "opencove node list": use -o table.',
    next: ['opencove node list --help'],
  })
  // A word after --text is content the caller is giving, never a target: no -o correction, so
  // the word is not read as a node to act on.
  for (const argv of [
    ['node', 'get', 'Ideas', '--text', 'hello'],
    ['note', 'get', '--text', 'Progress'],
    ['note', 'get', 'Progress', '--text=short'],
    ['terminal', 'read', '--node', 'Shell', '--text', 'foo'],
  ]) {
    const given = fixture()
    expect(await run(argv, given.io)).toBe(2)
    expect(given.error().message, argv.join(' ')).toBe(
      `Unknown option --text for "opencove ${argv.slice(0, 2).join(' ')}".`,
    )
    expect(given.error().next, argv.join(' ')).toEqual([
      `opencove ${argv.slice(0, 2).join(' ')} --help`,
    ])
  }
  // "false" asks for the opposite of the form: not corrected into it.
  const negated = fixture()
  expect(await run(['terminal', 'read', '--node', 'Shell', '--raw', 'false'], negated.io)).toBe(2)
  expect(negated.error().message).not.toContain('-o text')
  expect(negated.error().next?.join(' ')).not.toContain('-o text')
  // The name of an output form is never taken for a near option (--table for --title), with
  // any value and on a command without that form: a guess there could rename a node.
  for (const argv of [
    ['node', 'list', '--table', 'false'],
    ['node', 'list', '--table=false'],
    ['node', 'update', '--node', 'n1', '--table', 'x'],
    ['node', 'update', '--node', 'n1', '--table', 'false'],
  ]) {
    const plain = fixture()
    expect(await run(argv, plain.io)).toBe(2)
    expect(plain.error(), argv.join(' ')).toMatchObject({
      message: `Unknown option --table for "opencove ${argv.slice(0, 2).join(' ')}".`,
      next: [`opencove ${argv.slice(0, 2).join(' ')} --help`],
    })
  }
  // Beside an -o that names the same form the flag only repeats it: it is dropped, twice too.
  for (const [argv, next] of [
    [['node', 'list', '-o', 'table', '--table'], 'opencove node list -o table'],
    [['node', 'list', '--table', '--table'], 'opencove node list -o table'],
    [['node', 'list', '--output=table', '--table', 'true'], 'opencove node list --output=table'],
  ] as Array<[string[], string]>) {
    const repeated = fixture()
    expect(await run(argv, repeated.io)).toBe(2)
    expect(repeated.error(), argv.join(' ')).toMatchObject({
      message: 'Unknown option --table for "opencove node list": use -o table.',
      next: [next],
    })
    await expectNextParses(repeated.error().next!)
  }
  // A value attached to the flag is the caller's: the form is named, their words are not cut.
  const attached = fixture()
  expect(await run(['note', 'get', 'Progress', '--raw=short'], attached.io)).toBe(2)
  expect(attached.error()).toMatchObject({
    message: 'Unknown option --raw for "opencove note get": use -o text.',
    next: ['opencove note get --help'],
  })
  // --text with a value, where an option for content is declared, is that content.
  const command = {
    path: ['sample', 'read'],
    summary: 'Sample',
    options: { prompt: { type: 'string', description: 'Prompt' } },
    render: { text: () => '' },
  } as unknown as Command
  const answer = (argv: string[]) => {
    try {
      unknownOptionError('--text', argv, ['prompt'], command.path, command)
    } catch (error) {
      return error as CliError
    }
  }
  expect(answer(['sample', 'read', '--text', 'Go on'])).toMatchObject({
    message: 'Unknown option --text for "opencove sample read": use --prompt.',
    next: ["opencove sample read --prompt 'Go on'"],
  })
  expect(answer(['sample', 'read', '--text'])).toMatchObject({
    message: 'Unknown option --text for "opencove sample read": use -o text.',
    next: ['opencove sample read -o text'],
  })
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
      const args = await parseCommand([...words, ...tail], command, { env: {} } as CliIo)
      // A command's own rule can ask for an option too ("node update" its --node).
      command.validateBeforeConnect?.(args, {})
      break
    } catch (error) {
      const missing = /^Missing (?:required option )?(--[\w-]+)/.exec(
        String((error as Error).message),
      )
      if (!missing) {
        break
      }
      words.push(missing[1], 'Main')
    }
  }
  return words
}

it.each([
  [
    ['terminal', 'run', 'ls', '--node', 'Shell', '--wait'],
    'Unknown option --node for "opencove terminal run": it always starts a new terminal; "opencove terminal send" types into one you started.',
    'opencove terminal send --help',
  ],
  [
    ['space', 'list', '--git'],
    'Unknown option --git for "opencove space list": "opencove worktree list" shows the branch of every Space; "opencove space get --git" shows one Space\'s changes.',
    'opencove worktree list',
  ],
])('answers %j with what the command does instead', async (argv, message, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error()).toEqual({ code: 'cli.usage', retryable: false, message, next: [next] })
  await expectNextParses(f.error().next!)
})
