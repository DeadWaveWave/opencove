// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
import { primaryTarget } from '../../../src/app/cli/core/positionalTarget'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import { CliError } from '../../../src/app/cli/core/errors'
import type { CliIo } from '../../../src/app/cli/core/io'

function fixture(env: Record<string, string> = {}) {
  let stderr = ''
  const io: CliIo = {
    stdout: { write: () => undefined },
    stderr: { write: s => void (stderr += s) },
    env,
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

/** Split a command printed with shellWord back into argv (single quotes and "@self" only). */
function shellSplit(line: string): string[] {
  const words: string[] = []
  const pattern = /'((?:[^']|'\\'')*)'|"(@self)"|(\S+)/g
  for (const match of line.matchAll(pattern)) {
    words.push(match[1]?.replaceAll("'\\''", "'") ?? match[2] ?? match[3])
  }
  return words
}

async function outcome(argv: string[], env: Record<string, string>) {
  const command = resolveCommandPath(commands, argv)!
  try {
    const parsed = await parseCommand(argv, command, fixture(env).io)
    return { options: parsed.options, positionals: parsed.positionals }
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error
    }
    return { error: error.message }
  }
}

it('reads bare words as the primary target on every command that has one', async () => {
  for (const command of commands) {
    const key = primaryTarget(command)
    if (command.positionals?.length) {
      expect(key, command.path.join(' ')).toBeUndefined()
      continue
    }
    for (const env of [{}, { OPENCOVE_ENV: '1' }]) {
      const shorthand = [...command.path, 'Sample-1']
      if (!key) {
        const f = fixture(env)
        expect(await run(shorthand, f.io), shorthand.join(' ')).toBe(2)
        expect(f.io.fetch).not.toHaveBeenCalled()
        for (const line of f.error().next ?? []) {
          const [program, ...words] = shellSplit(line)
          expect(program).toBe('opencove')
          const target = resolveCommandPath(commands, words)
          expect(target, line).toBeDefined()
          const parsed = await outcome(words, env)
          expect(parsed.error ?? '', line).not.toMatch(/positional/)
        }
        continue
      }
      const label = command.path.join(' ')
      expect(await outcome(shorthand, env), label).toEqual(
        await outcome([...command.path, `--${key}`, 'Sample-1'], env),
      )
      if (command.options![key].multiple && !command.options!.to) {
        expect(await outcome([...shorthand, 'Sample-2'], env), label).toEqual(
          await outcome([...command.path, `--${key}`, 'Sample-1', `--${key}`, 'Sample-2'], env),
        )
      }
    }
  }
})

it('never takes a positional target beside the option, or more words than it accepts', async () => {
  const both = fixture()
  expect(await run(['node', 'get', '--node', 'a', '--pretty', 'b'], both.io)).toBe(2)
  // A word right after a flag may be that flag's mistaken value: not read as a second target.
  expect(both.error().message).toContain('Invalid positional arguments')
  // Right after the option's value, the word more likely belongs to an unquoted title.
  const unquoted = fixture()
  expect(await run(['node', 'get', '--node', 'My', 'Note'], unquoted.io)).toBe(2)
  expect(unquoted.error().next).toEqual(["opencove node get --node 'My Note'"])
  const two = fixture()
  expect(await run(['node', 'get', 'a', 'b'], two.io)).toBe(2)
  expect(two.error().next).toEqual(['opencove node get --node a', 'opencove node get --node b'])
})

it('reads "node move A B" as source and destination, but never runs it', async () => {
  const f = fixture()
  expect(await run(['node', 'move', 'Progress', 'Review'], f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error().message).toContain('Nothing was changed.')
  expect(f.error().next).toEqual(['opencove node move --node Progress --to Review'])
  const space = fixture()
  expect(await run(['space', 'move', 'Review', 'Archive', '--pretty'], space.io)).toBe(2)
  expect(space.error().next).toEqual(['opencove space move --space Review --to Archive --pretty'])
  const one = await outcome(['node', 'move', 'Progress', '--to', 'Review'], {})
  expect(one).toEqual(await outcome(['node', 'move', '--node', 'Progress', '--to', 'Review'], {}))
  const three = fixture()
  expect(await run(['node', 'move', 'a', 'b', '--to', 'Review'], three.io)).toBe(2)
  expect(three.io.fetch).not.toHaveBeenCalled()
  expect(three.error()).toMatchObject({
    message: 'node move takes one target; got 2: a, b. Nothing was changed.',
    next: ['opencove node move --node a --node b --to Review --dry-run'],
  })
})

it('reads the first free word as the target on a command with positional slots', async () => {
  const f = fixture()
  expect(await run(['website', 'navigate', 'Preview', 'http://localhost:5173/'], f.io)).toBe(2)
  expect(f.error().next).toEqual([
    'opencove website navigate --node Preview http://localhost:5173/',
  ])
  const words = shellSplit(f.error().next![0]).slice(1)
  expect(await outcome(words, {})).toMatchObject({ positionals: ['http://localhost:5173/'] })
  const extra = fixture()
  expect(await run(['website', 'navigate', 'a', 'b', 'c'], extra.io)).toBe(2)
  // The help command moved out of the hint into next.
  expect(extra.error().next).toEqual(['opencove website navigate --help'])
})

it('names unquoted words after a value and offers the quoted command', async () => {
  const f = fixture()
  const argv = ['node', 'create', 'agent', '--title', 'README', 'reader', '--prompt', 'Read it']
  expect(await run(argv, f.io)).toBe(2)
  const error = f.error()
  expect(error.message).toBe(
    'Unexpected word "reader" after --title README for "opencove node create agent": values with spaces need quotes. Nothing was changed.',
  )
  expect(error.next).toEqual([
    "opencove node create agent --title 'README reader' --prompt 'Read it'",
  ])
  const words = shellSplit(error.next![0]).slice(1)
  expect(await outcome(words, { OPENCOVE_ENV: '1' })).toMatchObject({
    options: { title: 'README reader', prompt: 'Read it' },
  })
  // On a command with a positional target both readings are offered; neither runs.
  const both = fixture()
  expect(await run(['terminal', 'send', '--text', 'hi', 'there'], both.io)).toBe(2)
  expect(both.io.fetch).not.toHaveBeenCalled()
  expect(both.error().next).toEqual([
    "opencove terminal send --text 'hi there'",
    'opencove terminal send --node there --text hi',
  ])
})

it.each([
  {
    argv: ['node', 'get', 'Progress', 'Reviewer'],
    message: 'node get takes one target; got 2: Progress, Reviewer.',
    next: ['opencove node get --node Progress', 'opencove node get --node Reviewer'],
  },
  {
    argv: ['node', 'get', 'A', 'B', 'C', 'D'],
    message: 'node get takes one target; got 4: A, B, C, D.',
    next: [
      'opencove node get --node A',
      'opencove node get --node B',
      'opencove node get --node C',
    ],
  },
  {
    argv: ['space', 'get', 'Main', 'Side', '--pretty'],
    message: 'space get takes one target; got 2: Main, Side.',
    next: ['opencove space get --space Main --pretty', 'opencove space get --space Side --pretty'],
  },
  {
    // A write that takes one target: the first one alone, never one per word.
    argv: ['space', 'archive', 'Main', 'Side'],
    message: 'space archive takes one target; got 2: Main, Side. Nothing was changed.',
    next: ['opencove space archive --space Main'],
  },
  {
    argv: ['node', 'get', 'note-x', '--node', 'note-y'],
    message: 'node get takes one target; got 2: note-y, note-x.',
    next: ['opencove node get --node note-y', 'opencove node get --node note-x'],
  },
])('names each target of a one-target command: $argv', async ({ argv, message, next }) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error().message).toBe(message)
  expect(f.error().hint).not.toMatch(/opencove/)
  expect(f.error().next).toEqual(next)
})

it('runs a command that names the same target twice', async () => {
  expect(await outcome(['node', 'get', 'note-x', '--node', 'note-x'], {})).toEqual(
    await outcome(['node', 'get', '--node', 'note-x'], {}),
  )
})
