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
  const requiredValues = new Set<string>()
  for (const command of commands) {
    const key = primaryTarget(command)
    if (command.positionals?.length) {
      expect(key, command.path.join(' ')).toBeUndefined()
      continue
    }
    for (const env of [{}, { OPENCOVE_ENV: '1' }]) {
      const shorthand = [...command.path, 'Sample-1']
      // A command without a target that still requires exactly one value reads the word as it
      // ("space create Research", "project add ./repo").
      const required = Object.entries(command.options ?? {}).filter(
        ([, spec]) => spec.required && !spec.selector,
      )
      const selects = Object.values(command.options ?? {}).some(
        spec => spec.required && spec.selector,
      )
      const value =
        !key &&
        !selects &&
        required.length === 1 &&
        required[0][1].type === 'string' &&
        !required[0][1].multiple
          ? required[0][0]
          : undefined
      if (value) {
        expect(await outcome(shorthand, env), shorthand.join(' ')).toEqual(
          await outcome([...command.path, `--${value}`, 'Sample-1'], env),
        )
        requiredValues.add(`${command.path.join(' ')} --${value}`)
        continue
      }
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
  // The commands a bare word completes this way: a new one is a decision, so it is listed.
  expect([...requiredValues].sort()).toEqual([
    'endpoint ping --endpoint-id',
    'endpoint remove --endpoint-id',
    'mount remove --mount',
    'mount resolve --mount',
    'node create task --requirement',
    'node create website --url',
    'project add --path',
    'pty attach --session',
    'pty spawn-in-mount --mount',
    'session final --session',
    'session get --session',
    'session kill --session',
    'space create --name',
  ])
})

it('never takes a positional target beside the option, or more words than it accepts', async () => {
  const both = fixture()
  expect(await run(['node', 'get', '--node', 'a', '--pretty', 'b'], both.io)).toBe(2)
  // A word right after a flag may be that flag's mistaken value: not read as a second target,
  // named as extra instead.
  expect(both.error().message).toContain('"b" is extra')
  expect(both.error().next).toEqual(['opencove node get --node a --pretty'])
  // Right after the option's value, the word more likely belongs to an unquoted title.
  const unquoted = fixture()
  expect(await run(['node', 'get', '--node', 'My', 'Note'], unquoted.io)).toBe(2)
  expect(unquoted.error().next).toEqual(["opencove node get --node 'My Note'"])
  const two = fixture()
  expect(await run(['node', 'get', 'a', 'b'], two.io)).toBe(2)
  expect(two.error().next).toEqual([
    "opencove node get --node 'a b'",
    'opencove node get --node a',
    'opencove node get --node b',
  ])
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
    message:
      'node move takes one target; got 2: a, b. A name with spaces needs quotes. Nothing was changed.',
    // Every write line is previewed first: the dry run, then the real run.
    next: [
      "opencove node move --node 'a b' --to Review --dry-run",
      "opencove node move --node 'a b' --to Review",
      'opencove node move --node a --node b --to Review --dry-run',
      'opencove node move --node a --node b --to Review',
    ],
  })
})

it('runs target then content: the first word is the target, the rest fill the slots', async () => {
  const same = async (short: string[], full: string[], env: Record<string, string> = {}) =>
    expect(await outcome(short, env), short.join(' ')).toEqual(await outcome(full, env))
  await same(
    ['website', 'navigate', 'Preview', 'http://localhost:5173/'],
    ['website', 'navigate', '--node', 'Preview', 'http://localhost:5173/'],
  )
  await same(
    ['agent', 'prompt', 'Helper', 'Review the changes', '--wait', '--read'],
    ['agent', 'prompt', '--node', 'Helper', 'Review the changes', '--wait', '--read'],
  )
  // A value between the two words belongs to its option.
  await same(
    ['agent', 'prompt', 'Helper', '--expect-turn', 'turn-123', 'Include refunds'],
    ['agent', 'prompt', '--node', 'Helper', '--expect-turn', 'turn-123', 'Include refunds'],
  )
  // The text given as its option leaves the one word for the target.
  await same(
    ['agent', 'prompt', 'Helper', '--text', 'hi'],
    ['agent', 'prompt', '--node', 'Helper', '--text', 'hi'],
  )
  await same(
    ['agent', 'prompt', 'Helper', '--text-file', '-'],
    ['agent', 'prompt', '--node', 'Helper', '--text-file', '-'],
  )
  await same(
    ['worktree', 'rename-branch', 'Review', 'fix-login'],
    ['worktree', 'rename-branch', '--space', 'Review', 'fix-login'],
    { OPENCOVE_ENV: '1' },
  )
  expect(await outcome(['agent', 'prompt', 'Helper', 'Review the changes'], {})).toMatchObject({
    options: { node: 'Helper' },
    positionals: ['Review the changes'],
  })
  // One word stays the text: the missing target is named, never guessed.
  const one = fixture()
  expect(await run(['agent', 'prompt', 'Review the changes'], one.io)).toBe(2)
  expect(one.error().message).toBe('Missing required option --node for "opencove agent prompt".')
  const extra = fixture()
  expect(await run(['website', 'navigate', 'a', 'b', 'c'], extra.io)).toBe(2)
  // Nothing there is free text: the extra word is named, and next is the line without it.
  expect(extra.error().message).toContain('"c" is one too many')
  expect(extra.error().next).toEqual(['opencove website navigate a b'])
})

it('offers the runnable reading when the target word follows an unquoted text value', async () => {
  const f = fixture()
  expect(await run(['agent', 'prompt', '--text', 'hello', 'world'], f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  // The quoted reading has no target, which agent prompt requires: only the runnable one.
  expect(f.error().next).toEqual(['opencove agent prompt --node world --text hello'])
  // A value from a fixed list cannot have lost a word: the word after it is the target.
  expect(await outcome(['node', 'update', '--status', 'done', 'Fix login'], {})).toEqual(
    await outcome(['node', 'update', '--node', 'Fix login', '--status', 'done'], {}),
  )
})

it('reads a second word as the one value the command still requires', async () => {
  expect(await outcome(['note', 'append', 'Progress', 'Review complete'], {})).toEqual(
    await outcome(['note', 'append', '--node', 'Progress', '--text', 'Review complete'], {}),
  )
  expect(await outcome(['note', 'append', 'Progress', 'Review complete'], {})).toMatchObject({
    options: { node: 'Progress', text: 'Review complete' },
    positionals: [],
  })
  expect(await outcome(['project', 'rename', 'Lab', 'Lab 2'], {})).toEqual(
    await outcome(['project', 'rename', '--project', 'Lab', '--name', 'Lab 2'], {}),
  )
  // With the value given as its option, two words are two targets again.
  for (const text of [
    ['--text', 'x'],
    ['--text-file', '-'],
  ]) {
    const given = fixture()
    expect(await run(['note', 'append', 'Progress', 'Notes', ...text], given.io)).toBe(2)
    expect(given.io.fetch).not.toHaveBeenCalled()
    expect(given.error().message).toBe(
      'note append takes one target; got 2: Progress, Notes. A name with spaces needs quotes. Nothing was changed.',
    )
    // Most often one name written without quotes: that reading comes first.
    expect(given.error().next![0]).toBe(
      `opencove note append --node 'Progress Notes' ${text[0]} ${text[1]}`,
    )
  }
})

it.each([
  {
    argv: ['note', 'update', 'Progress', 'new text', '--dry-run'],
    message:
      '"opencove note update" reads one bare word, its target; "new text" needs its option. Nothing was changed.',
    next: [
      "opencove note update --node Progress --text 'new text' --dry-run",
      "opencove note update --node Progress --title 'new text' --dry-run",
    ],
  },
  {
    argv: ['task', 'update', 'Fix login', 'Use OAuth'],
    message:
      '"opencove task update" reads one bare word, its target; "Use OAuth" needs its option. Nothing was changed.',
    next: [
      "opencove task update --node 'Fix login' --requirement 'Use OAuth'",
      "opencove task update --node 'Fix login' --title 'Use OAuth'",
    ],
  },
  {
    argv: ['terminal', 'send', 'Shell', 'pnpm test', '--enter'],
    message:
      '"opencove terminal send" reads one bare word, its target; "pnpm test" needs its option. Nothing was changed.',
    next: ["opencove terminal send --node Shell --text 'pnpm test' --enter"],
  },
  {
    // A word from an option's fixed list goes to that option alone.
    argv: ['node', 'convert', 'Idea', 'task'],
    message:
      '"opencove node convert" reads one bare word, its target; "task" needs its option. Nothing was changed.',
    next: ['opencove node convert --node Idea --kind task'],
  },
  {
    argv: ['space', 'update', 'Review', 'Code review'],
    message:
      '"opencove space update" reads one bare word, its target; "Code review" needs its option. Nothing was changed.',
    next: ["opencove space update --space Review --name 'Code review'"],
  },
])(
  'keeps a second word under each option it may have meant: $argv',
  async ({ argv, message, next }) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(2)
    expect(f.io.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toBe(message)
    expect(f.error().hint).not.toMatch(/opencove/)
    expect(f.error().next).toEqual(next)
    for (const line of next) {
      const parsed = await outcome(shellSplit(line).slice(1), {})
      expect(parsed.error, line).toBeUndefined()
    }
  },
)

it('names unquoted words after a value and offers the quoted command', async () => {
  // The caller is inside OpenCove, where the quoted line is complete.
  const f = fixture({
    OPENCOVE_ENV: '1',
    OPENCOVE_NODE_ID: 'node-123456',
    OPENCOVE_SPACE_ID: 'space-123456',
    OPENCOVE_PROJECT_ID: 'project-123456',
  })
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
  // On a command whose target is required only the target reading runs; nothing is sent.
  const both = fixture()
  expect(await run(['terminal', 'send', '--text', 'hi', 'there'], both.io)).toBe(2)
  expect(both.io.fetch).not.toHaveBeenCalled()
  expect(both.error().next).toEqual(['opencove terminal send --node there --text hi'])
})

it.each([
  {
    argv: ['node', 'get', 'Progress', 'Reviewer'],
    message:
      'node get takes one target; got 2: Progress, Reviewer. A name with spaces needs quotes.',
    next: [
      "opencove node get --node 'Progress Reviewer'",
      'opencove node get --node Progress',
      'opencove node get --node Reviewer',
    ],
  },
  {
    argv: ['node', 'get', 'A', 'B', 'C', 'D'],
    message: 'node get takes one target; got 4: A, B, C, D. A name with spaces needs quotes.',
    next: [
      "opencove node get --node 'A B C D'",
      'opencove node get --node A',
      'opencove node get --node B',
    ],
  },
  {
    argv: ['space', 'get', 'Main', 'Side', '--pretty'],
    message: 'space get takes one target; got 2: Main, Side. A name with spaces needs quotes.',
    next: [
      "opencove space get --space 'Main Side' --pretty",
      'opencove space get --space Main --pretty',
      'opencove space get --space Side --pretty',
    ],
  },
  {
    // A write that takes one target: the words as one name, then the first one alone; never
    // one per word.
    argv: ['space', 'archive', 'Main', 'Side'],
    message:
      'space archive takes one target; got 2: Main, Side. A name with spaces needs quotes. Nothing was changed.',
    next: [
      "opencove space archive --space 'Main Side' --dry-run",
      "opencove space archive --space 'Main Side'",
      'opencove space archive --space Main --dry-run',
      'opencove space archive --space Main',
    ],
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

it('a previewed write puts --dry-run before "--", never after it as a word', async () => {
  const f = fixture()
  expect(await run(['space', 'archive', 'Main', '--', 'Side'], f.io)).toBe(2)
  const next = f.error().next as string[]
  expect(next.filter(line => line.includes('--dry-run')).length).toBeGreaterThan(0)
  for (const line of next) {
    const words = line.split(' ')
    const end = words.indexOf('--')
    expect(end === -1 || words.indexOf('--dry-run') < end, line).toBe(true)
  }
})
