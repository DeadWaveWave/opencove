// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
import { defineCommand, type Command } from '../../../src/app/cli/core/command'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'

function fixture(options: { tty?: boolean; env?: Record<string, string> } = {}) {
  let stdout = '',
    stderr = ''
  const io: CliIo = {
    stdout: { write: s => void (stdout += s) },
    stderr: { isTTY: options.tty ?? false, write: s => void (stderr += s) },
    env: options.env ?? {},
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => ''),
    readStdinText: vi.fn(async () => ''),
    defaultProfiles: () => ({ primary: '/tmp/opencove-test/profile-a', others: [] }),
  }
  return {
    io,
    out: () => stdout,
    err: () => stderr,
    error: () => JSON.parse(stderr).error as Record<string, unknown>,
  }
}
const command = (path: string[]) => commands.find(c => c.path.join(' ') === path.join(' '))!

it('resolves the longest command path, so a prefix command coexists with longer ones', async () => {
  const updateNode = defineCommand({
    path: ['node', 'update'],
    summary: 'Update any node',
    connect: false,
    positionals: [{ name: 'kind' }],
    options: { node: { type: 'string', required: true, description: 'Node' } },
  })
  const updateNote = defineCommand({
    path: ['node', 'update', 'note'],
    summary: 'Update a note',
    connect: false,
    options: { node: { type: 'string', required: true, description: 'Node' } },
  })
  for (const registry of [
    [updateNode, updateNote],
    [updateNote, updateNode],
  ] as Command[][]) {
    expect(resolveCommandPath(registry, ['node', 'update', 'note'])).toBe(updateNote)
    expect(resolveCommandPath(registry, ['node', 'update'])).toBe(updateNode)
    expect(resolveCommandPath(registry, ['node', 'update', 'website'])).toBe(updateNode)
    expect(resolveCommandPath(registry, ['node'])).toBeUndefined()
  }
  const f = fixture()
  const parsed = await parseCommand(['node', 'update', 'website', '--node', 'n'], updateNode, f.io)
  expect(parsed.positionals).toEqual(['website'])
})

it('reports an unknown command before any option of it, with or without --help', async () => {
  for (const argv of [
    // "space delete" became a redirect to space archive; an unrelated verb keeps the check.
    ['space', 'explode', '--space', 'Review'],
    ['space', 'explode', '--help'],
  ]) {
    const f = fixture()
    expect(await run([...argv, '-o', 'json'], f.io)).toBe(2)
    expect(f.out()).toBe('')
    expect(f.error()).toEqual({
      code: 'cli.usage',
      retryable: false,
      message:
        'Unknown command "space explode". "opencove space" has: archive, create, get, list, move, update.',
      hint: 'The next command lists its commands.',
      next: ['opencove space --help'],
    })
    expect(f.io.fetch).not.toHaveBeenCalled()
  }
})

it('names the missing verb of a group and completes it from the options given', async () => {
  const bare = fixture()
  expect(await run(['canvas', 'focus'], bare.io)).toBe(2)
  expect(bare.error()).toMatchObject({
    message: '"opencove canvas focus" needs a node or Space name, or a command: node, space.',
    next: ['opencove canvas focus --help'],
  })
  expect(bare.error().hint).not.toContain('Did you mean')
  // The option names the kind, so "canvas focus --node Review" runs canvas focus node
  // (cliGuessedReads.spec.ts); a non-kind option completes the command in next.
  const inside = {
    OPENCOVE_ENV: '1',
    OPENCOVE_NODE_ID: 'node-123456',
    OPENCOVE_SPACE_ID: 'space-123456',
    OPENCOVE_PROJECT_ID: 'project-123456',
  }
  const given = fixture({ env: inside })
  expect(await run(['canvas', 'focus', '--worker', 'Home', '--path', '/repo'], given.io)).toBe(2)
  expect(given.error().next).toEqual([
    'opencove canvas focus space --worker Home --path /repo',
    'opencove canvas focus --help',
  ])
  // A locator the command itself refuses (--worker without its --path) is not completed.
  const partial = fixture({ env: inside })
  expect(await run(['canvas', 'focus', '--worker', 'Home'], partial.io)).toBe(2)
  expect(partial.error().next).toEqual(['opencove canvas focus --help'])
})

it('moves one stray positional into a required selector that is not the primary target', async () => {
  // worktree create has no positional target: its --space defaults to the caller's Space.
  const f = fixture()
  expect(await run(['worktree', 'create', 'Review', '--pretty'], f.io)).toBe(2)
  expect(f.error()).toMatchObject({
    code: 'cli.usage',
    message: expect.stringContaining('Nothing was changed.'),
    next: ['opencove worktree create --space Review --pretty'],
  })
  expect(f.io.fetch).not.toHaveBeenCalled()
  // Two positionals, or an explicit selector: the word nothing reads is named and left out.
  const two = fixture()
  expect(await run(['worktree', 'create', 'a', 'b'], two.io)).toBe(2)
  expect(two.error().message).toContain('"b" is extra')
  expect(two.error().next).toEqual(['opencove worktree create --space a'])
  const explicit = fixture()
  expect(await run(['node', 'get', '--node', 'a', '--pretty', 'b'], explicit.io)).toBe(2)
  expect(explicit.error().message).toContain('"b" is extra')
})

it('renders next commands on a TTY after the hint', async () => {
  const f = fixture({ tty: true })
  expect(await run(['node', 'move', 'Example', 'Review'], f.io)).toBe(2)
  expect(f.err()).toBe(
    'error[cli.usage]: "opencove node move" takes the node to move as --node and the destination as --to, not as positional arguments. Nothing was changed.\n' +
      '  hint: The next command is yours with the target written as an option.\n' +
      '  next: opencove node move --node Example --to Review\n',
  )
})

it('prints the same text for "help [words]" as for "[words] --help"', async () => {
  for (const words of [[], ['node'], ['node', 'get'], ['canvas', 'focus'], ['events']]) {
    const viaWord = fixture()
    const viaFlag = fixture()
    expect(await run(['help', ...words], viaWord.io)).toBe(0)
    expect(await run([...words, '--help'], viaFlag.io)).toBe(0)
    expect(viaWord.out()).toBe(viaFlag.out())
    expect(viaWord.out()).not.toBe('')
  }
})

it('prints a bundled skill topic for "help <topic>" and rejects unknown words', async () => {
  const viaWord = fixture()
  const viaSkill = fixture()
  expect(await run(['help', 'wait'], viaWord.io)).toBe(0)
  expect(await run(['skill', 'wait'], viaSkill.io)).toBe(0)
  expect(viaWord.out()).toBe(viaSkill.out())
  const unknown = fixture()
  expect(await run(['help', 'bogus'], unknown.io)).toBe(2)
  expect(unknown.error()).toMatchObject({ code: 'cli.usage', message: 'Unknown command "bogus".' })
})

it('accepts --flag, --no-flag and --flag true|false for every boolean option', async () => {
  const io = fixture({ env: {} }).io
  const create = command(['node', 'create', 'website'])
  const update = command(['node', 'update', 'website'])
  const base = ['node', 'create', 'website', '--space', 'space-1', '--url', 'https://example.com']
  for (const [flags, pinned] of [
    [['--pinned'], true],
    [['--pinned', 'true'], true],
    [['--pinned=true'], true],
    [['--pinned', 'false'], false],
    [['--no-pinned'], false],
    [[], false],
  ] as const) {
    const args = await parseCommand([...base, ...flags], create, io)
    expect(create.buildInput!(args)).toMatchObject({ data: { pinned } })
  }
  const updateBase = ['node', 'update', 'website', '--node', 'node-1']
  for (const [flags, pinned] of [
    [['--pinned'], true],
    [['--pinned', 'true'], true],
    [['--pinned', 'false'], false],
    [['--no-pinned'], false],
    [['--pinned', '--url', 'https://example.com'], true],
  ] as const) {
    const args = await parseCommand([...updateBase, ...flags], update, io)
    expect(update.buildInput!(args)).toMatchObject({ data: { pinned } })
  }
  // --pinned is a boolean on update too: a non-boolean word is a stray positional.
  await expect(parseCommand([...updateBase, '--pinned', 'yes'], update, io)).rejects.toThrow(
    '"yes" is extra',
  )
  await expect(
    parseCommand([...updateBase, '--pinned', '--no-pinned'], update, io),
  ).rejects.toThrow('may only be specified once')
})

it('keeps --timeout as the wait budget where declared and adds --request-timeout', async () => {
  const io = fixture().io
  const wait = await parseCommand(
    [
      'agent',
      'wait',
      '--node',
      'n',
      '--until',
      'idle',
      '--timeout',
      '2m',
      '--request-timeout',
      '5s',
    ],
    command(['agent', 'wait']),
    io,
  )
  expect(wait.options).toMatchObject({ timeout: 120000, 'request-timeout': 5000 })
  for (const flags of [
    ['--request-timeout', '3s'],
    ['--timeout', '3000'],
    ['--request-timeout', '3000'],
  ]) {
    const ping = await parseCommand(['ping', ...flags], command(['ping']), io)
    expect(ping.options).toMatchObject({ timeout: 3000, 'request-timeout': 3000 })
  }
  await expect(
    parseCommand(['ping', '--timeout', '1s', '--request-timeout', '2s'], command(['ping']), io),
  ).rejects.toThrow('not both')
  await expect(
    parseCommand(['ping', '--request-timeout', '0'], command(['ping']), io),
  ).rejects.toThrow('Request timeout must be positive')
})

it('limits each request by --request-timeout', async () => {
  const f = fixture({
    env: { OPENCOVE_CONTROL_URL: 'http://fixture', OPENCOVE_CONTROL_TOKEN: 't' },
  })
  f.io.fetch = vi.fn(
    (_url: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))),
      ),
  )
  const started = Date.now()
  expect(await run(['ping', '--request-timeout', '20ms', '-o', 'json'], f.io)).toBe(124)
  expect(Date.now() - started).toBeLessThan(5000)
  expect(f.error()).toMatchObject({ code: 'transport.timeout' })
})

it('states which timeout --timeout is in the help of commands with a wait budget', async () => {
  for (const path of [
    ['agent', 'wait'],
    ['agent', 'prompt'],
    ['agent', 'delivery'],
    ['events'],
    ['node', 'create', 'agent'],
  ]) {
    const f = fixture()
    expect(await run([...path, '--help'], f.io)).toBe(0)
    // The option's own text names its budget, or the note after it does (never both).
    const timeout = f
      .out()
      .split('\n')
      .find(line => /^ {2}--timeout /.test(line))
    expect(timeout, path.join(' ')).toMatch(/budget/i)
    expect(f.out()).toMatch(/\nMore: opencove help .*waiting/)
  }
  // Global options moved from the root help to the "help options" topic.
  const root = fixture()
  expect(await run(['help', 'options'], root.io)).toBe(0)
  expect(root.out()).toContain('--request-timeout <duration>')
  expect(root.out()).toContain('--no-flag')
})
