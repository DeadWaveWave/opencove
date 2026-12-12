// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { parseCommand } from '../../../src/app/cli/core/args'
import { run } from '../../../src/app/cli/core/run'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import { CliError } from '../../../src/app/cli/core/errors'
import type { CliIo } from '../../../src/app/cli/core/io'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'

function io(env: Record<string, string> = {}): CliIo {
  return {
    stdout: { write: () => undefined },
    stderr: { write: () => undefined },
    env,
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => 'text'),
    readStdinText: vi.fn(async () => 'text'),
  }
}

type Outcome =
  | { options: Record<string, unknown>; positionals: string[] }
  | { code: string; message: string; next: string[] }

async function outcome(argv: string[], env: Record<string, string> = {}): Promise<Outcome> {
  const command = resolveCommandPath(commands, argv)!
  try {
    const parsed = await parseCommand(argv, command, io(env))
    return { options: parsed.options, positionals: parsed.positionals }
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error
    }
    return { code: error.code, message: error.message, next: error.next ?? [] }
  }
}

/** A `next` line as argv, after `opencove`. */
function argvOf(line: string): string[] {
  const words = decodeShellWords(line)
  expect(words, line).not.toBeNull()
  expect(words![0]).toBe('opencove')
  return words!.slice(1)
}

/** Every `next` of a refusal parses without a usage error. */
async function expectRunnableNext(result: Outcome, env: Record<string, string> = {}) {
  if (!('next' in result)) {
    return
  }
  for (const line of result.next) {
    expect(line).not.toContain(' -- --')
    const parsed = await outcome(argvOf(line), env)
    expect('code' in parsed ? `${parsed.code}: ${parsed.message}` : 'parsed', line).toBe('parsed')
  }
}

it.each([
  { argv: ['note', 'append', 'hello', '--node', 'Progress'], node: 'Progress', text: 'hello' },
  { argv: ['note', 'append', '--node', 'Progress', 'hello'], node: 'Progress', text: 'hello' },
  { argv: ['note', 'append', 'Progress', 'hello'], node: 'Progress', text: 'hello' },
  { argv: ['note', 'append', '--note', 'Progress', 'hello'], node: 'Progress', text: 'hello' },
])('reads the target and the text in any order: $argv', async ({ argv, node, text }) => {
  expect(await outcome(argv)).toMatchObject({ options: { node, text } })
})

it('reads the name beside its target option, in either order', async () => {
  expect(await outcome(['project', 'rename', 'Lab 2', '--project', 'Lab'])).toMatchObject({
    options: { project: 'Lab', name: 'Lab 2' },
  })
})

it.each([
  {
    argv: ['note', 'append', 'Progress', 'hello', 'world'],
    message:
      '"opencove note append" reads two bare words, its target and its text; got 3. Text with spaces needs quotes. Nothing was changed.',
    next: ["opencove note append --node Progress --text 'hello world'"],
  },
  {
    argv: ['note', 'append', '--node', 'Progress', 'hello', 'world'],
    next: ["opencove note append --node Progress --text 'hello world'"],
  },
  {
    argv: ['note', 'append', 'Progress', '--text', 'hello', 'world'],
    next: ["opencove note append Progress --text 'hello world'"],
  },
  {
    argv: ['project', 'rename', 'Lab', 'New', 'Name'],
    next: ["opencove project rename --project Lab --name 'New Name'"],
  },
  {
    argv: ['terminal', 'send', 'Shell', 'echo', 'hi', '--enter'],
    first: "opencove terminal send --node Shell --text 'echo hi' --enter",
  },
  {
    argv: ['task', 'update', 'Fix login', '--requirement', 'Use', 'OAuth', 'instead'],
    next: ["opencove task update 'Fix login' --requirement 'Use OAuth instead'"],
  },
  {
    argv: ['agent', 'prompt', 'Helper', 'hello', 'there'],
    next: ["opencove agent prompt --node Helper --text 'hello there'"],
  },
  {
    argv: ['agent', 'prompt', '--node', 'Helper', 'hello', 'there'],
    next: ["opencove agent prompt --node Helper --text 'hello there'"],
  },
  {
    argv: ['terminal', 'run', '--space', 'Main', 'npm', 'test'],
    next: ["opencove terminal run --space Main 'npm test'"],
  },
  {
    argv: ['node', 'create', 'note', 'Hello', 'world', '--space', 'Main'],
    first: "opencove node create note --text 'Hello world' --space Main",
  },
  {
    argv: ['note', 'update', '--', 'Progress', 'hello'],
    first: 'opencove note update --node Progress --text hello',
  },
  { argv: ['node', 'move', '--', 'A', 'B'], next: ['opencove node move --node A --to B'] },
  {
    argv: ['node', 'get', '--', 'A', 'B'],
    next: [
      "opencove node get --node 'A B'",
      'opencove node get --node A',
      'opencove node get --node B',
    ],
  },
  {
    argv: ['website', 'navigate', 'Docs', 'https://example.org', 'extra'],
    message:
      '"opencove website navigate" reads 2 bare words, its target and its url; "extra" is one too many. Nothing was changed.',
    next: ['opencove website navigate Docs https://example.org'],
  },
])('keeps every word in next: $argv', async ({ argv, message, next, first }) => {
  const result = await outcome(argv)
  expect(result).toMatchObject({ code: 'cli.usage' })
  if (message) {
    expect(result).toMatchObject({ message })
  }
  if (next) {
    expect(result).toMatchObject({ next })
  }
  if (first) {
    expect((result as { next: string[] }).next[0]).toBe(first)
  }
  await expectRunnableNext(result)
})

it('runs the words after -- as the command of terminal run', async () => {
  expect(
    await outcome(['terminal', 'run', '--space', 'Main', '--', 'npm', 'test', '--watch']),
  ).toMatchObject({ positionals: ['npm test --watch'] })
  expect(
    await outcome(['terminal', 'run', '--space', 'Main', '--', 'sh', '-c', 'echo hi']),
  ).toMatchObject({ positionals: ["sh -c 'echo hi'"] })
  expect(await outcome(['terminal', 'run', '--space', 'Main', '--', 'npm test'])).toMatchObject({
    positionals: ['npm test'],
  })
})

it('reads several search words as the query', async () => {
  expect(await outcome(['search', 'dark', 'mode'])).toMatchObject({ positionals: ['dark mode'] })
  expect(await outcome(['search', 'dark mode', 'theme'])).toMatchObject({
    positionals: ['"dark mode" theme'],
  })
})

it('answers a watch verb after events with the stream itself', async () => {
  for (const verb of ['watch', 'tail', 'follow', 'stream']) {
    const result = await outcome(['events', verb, 'Helper'])
    expect(result).toMatchObject({ code: 'cli.usage', next: ['opencove events Helper'] })
    expect((result as { message: string }).message).toContain(JSON.stringify(verb))
  }
  expect(await outcome(['events', 'watch'])).toMatchObject({ next: ['opencove events'] })
  // A node may still be called "watch".
  expect(await outcome(['events', '--node', 'watch'])).toMatchObject({
    options: { node: ['watch'] },
  })
})

it('names bare-word targets of events as targets, never as a repeated option', async () => {
  let stderr = ''
  const f = { ...io(), stderr: { write: (s: string) => void (stderr += s) } }
  expect(await run(['events', 'Helper', 'Reviewer'], f)).toBe(2)
  const message = JSON.parse(stderr).error.message as string
  expect(message).toContain('got 2 targets: Helper, Reviewer')
  expect(message).not.toContain('Repeated')
})

it('names the target spelling the caller typed, and its dedupe next runs', async () => {
  const twice = await outcome(['task', 'done', '--task', 'A', '--node', 'B', '--task', 'A'])
  expect(twice).toMatchObject({
    code: 'cli.usage',
    next: ['opencove task done --task A', 'opencove task done --node B'],
  })
  await expectRunnableNext(twice)
  // One spelling repeated is the ordinary check, named as typed.
  expect(await outcome(['task', 'done', '--task', 'A', '--task', 'B'])).toMatchObject({
    message: 'Option --task may only be specified once.',
  })
  const glued = await outcome(['note', 'update', '--note', 'My', 'Note'])
  expect(glued).toMatchObject({ next: ["opencove note update --note 'My Note'"] })
  expect((glued as { message: string }).message).toContain('after --note My')
})
