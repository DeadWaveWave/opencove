// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commandWords, globals, parseCommand } from '../../../src/app/cli/core/args'
import { allRedirects, pluralOf, redirectFor } from '../../../src/app/cli/core/commandRedirects'
import {
  guessedCommand,
  knownGroupDepth,
  looseArgs,
  resolveCommandPath,
} from '../../../src/app/cli/core/commandResolution'
import { shellWord } from '../../../src/app/cli/core/shellWord'
import { plausibleNames } from '../../../src/app/cli/core/suggestions'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'
import type { Command } from '../../../src/app/cli/core/command'

function fixture(env: Record<string, string> = {}) {
  let stderr = '',
    stdout = ''
  const io: CliIo = {
    stdout: { write: s => void (stdout += s) },
    stderr: { write: s => void (stderr += s) },
    env,
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => 'text'),
    readStdinText: vi.fn(async () => 'text'),
  }
  return {
    io,
    out: () => stdout,
    stderr: () => stderr,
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

const commandRedirects = allRedirects(commands)
/** Declared, not listed: a removal can preview itself and could close the caller's own node. */
const removes = (command: (typeof commands)[number]) =>
  Boolean(command.options?.['dry-run'] && command.options['including-self'])
const find = (path: readonly string[]) => commands.find(c => c.path.join(' ') === path.join(' '))
/** A redirect target: a command, or the root (path []) with a global flag such as --version. */
const targetOf = (path: readonly string[]): Command | undefined =>
  path.length ? find(path) : { path: [], summary: '', connect: false }

const specs = { ...globals, ...Object.assign({}, ...commands.map(c => c.options)) }
/**
 * How the CLI answers a guess: a guess that names one command that only reads runs it (the line
 * it ran is the single next), anything else is refused before connecting with its next commands.
 */
async function guessAnswer(argv: string[]) {
  const words = commandWords(argv, specs)
  const ran = resolveCommandPath(commands, words)
    ? undefined
    : guessedCommand(commands, words, n => looseArgs(argv, specs, n), new Set(Object.keys(globals)))
  if (ran) {
    return {
      ran: true,
      message: undefined,
      hint: undefined,
      next: [['opencove', ...ran.argv.map(shellWord)].join(' ')],
    }
  }
  const f = fixture()
  expect(await run(argv, f.io), argv.join(' ')).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  return { ran: false, ...f.error() }
}

it('points every redirect at a real command and never shadows one', () => {
  for (const redirect of commandRedirects) {
    expect(redirect.message.endsWith('.')).toBe(true)
    for (const target of redirect.targets) {
      expect(targetOf(target.path), target.path.join(' ')).toBeDefined()
      for (const name of [...Object.keys(target.from ?? {}), ...(target.needs ?? [])]) {
        expect(
          targetOf(target.path)!.options?.[name],
          `${target.path.join(' ')} --${name}`,
        ).toBeDefined()
      }
    }
    for (const guess of redirect.paths) {
      expect(resolveCommandPath(commands, guess), guess.join(' ')).toBeUndefined()
    }
  }
})

it('builds next commands that parse against the real registry', async () => {
  for (const redirect of commandRedirects) {
    for (const guess of redirect.paths) {
      const given = new Map<string, string>()
      for (const target of redirect.targets) {
        const command = targetOf(target.path)!
        for (const [name, spec] of Object.entries(command.options ?? {})) {
          const source = target.from?.[name]?.find(item => typeof item === 'string')
          if (source !== undefined) {
            given.set(source, 'Sample value')
          } else if (spec.required && !spec.defaultSelf) {
            given.set(name, 'Sample value')
          }
        }
      }
      const positionals = Math.max(
        0,
        // A conditional target (open a folder or a file) is walked by its own test below.
        ...redirect.targets
          .filter(target => !target.when)
          .map(target => targetOf(target.path)!.positionals?.filter(p => p.required).length ?? 0),
      )
      const argv = [
        ...guess,
        ...Array.from({ length: positionals }, () => 'Sample word'),
        ...[...given].flatMap(([name, value]) => [`--${name}`, value]),
      ]
      // A read with one target runs: the line it ran is checked like a next command.
      const answer = await guessAnswer(argv)
      const { message, next } = answer
      if (!answer.ran) {
        expect(message).toContain(`"opencove ${guess.join(' ')}" is not a command.`)
        expect(message).toContain('Nothing was changed.')
      }
      // A removal target is offered twice: its --dry-run preview first, then the command. A
      // target with a condition (open: a URL, a folder or a file) is offered when it applies.
      const loose = looseArgs(argv, {}, guess.length)
      expect(next ?? []).toHaveLength(
        redirect.targets
          .filter(t => t.when?.(loose) ?? true)
          .reduce((n, t) => n + (removes(targetOf(t.path)!) ? 2 : 1), 0),
      )
      for (const line of next ?? []) {
        expect(line, line).not.toMatch(/--help$/)
        const [program, ...words] = shellSplit(line)
        expect(program).toBe('opencove')
        if (redirect.targets.some(t => !t.path.length) && words.every(w => w.startsWith('--'))) {
          // The root with a global flag: "opencove --version" runs without a Worker.
          expect(await run(words, fixture().io), line).toBe(0)
          continue
        }
        const command = resolveCommandPath(commands, words)
        expect(command, line).toBeDefined()
        expect(redirect.targets.map(t => t.path.join(' '))).toContain(command!.path.join(' '))
        // Parsed as the CLI's main caller, an agent in a canvas terminal, sees it.
        const inside = fixture({ OPENCOVE_ENV: '1' }).io
        await expect(parseCommand(words, command!, inside), line).resolves.toBeDefined()
      }
    }
  }
})

it.each([
  {
    argv: ['agent', 'tell', 'Helper', 'hello', 'there'],
    next: "opencove agent prompt --node Helper --text 'hello there'",
  },
  {
    argv: ['terminal', 'write', 'Shell', 'hello', 'world'],
    next: "opencove terminal send --node Shell --text 'hello world'",
  },
  {
    argv: ['node', 'rename', 'Progress', 'New', 'Title'],
    next: "opencove node update --node Progress --title 'New Title'",
  },
  {
    // A word beside the text option would compete with it: the target's help instead.
    argv: ['agent', 'tell', 'Helper', '--text', 'hi', 'there'],
    next: 'opencove agent prompt --help',
  },
])('joins the free text of a redirect into its option: $argv', async ({ argv, next }) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().next).toEqual([next])
})

it('builds a next that parses for every redirect given multi-word free text', async () => {
  for (const redirect of commandRedirects) {
    const indexes = redirect.targets.flatMap(target =>
      Object.values(target.from ?? {}).flatMap(sources =>
        sources.filter((source): source is number => typeof source === 'number'),
      ),
    )
    if (!indexes.length) {
      continue
    }
    for (const guess of redirect.paths) {
      // The word at the last index the redirect reads, then one more: "… hello there".
      const words = Array.from({ length: Math.max(...indexes) }, (_, i) => `Word${i}`)
      const argv = [...guess, ...words, 'hello', 'there']
      const f = fixture()
      expect(await run(argv, f.io), argv.join(' ')).toBe(2)
      for (const line of f.error().next ?? []) {
        if (line.endsWith('--help')) {
          continue
        }
        const parsed = shellSplit(line).slice(1)
        const command = resolveCommandPath(commands, parsed)
        expect(command, line).toBeDefined()
        const result = await parseCommand(parsed, command!, fixture({ OPENCOVE_ENV: '1' }).io)
        // The free text stays one value, never split between an option and a slot.
        const values = [...Object.values(result.options), ...result.positionals].flat()
        expect(
          values.some(value => String(value).endsWith('hello there')),
          line,
        ).toBe(true)
      }
    }
  }
})

it('builds the redirect from positionals and falls back to help when a value is missing', async () => {
  const positional = fixture()
  expect(await run(['node', 'rename', 'Example', 'New name'], positional.io)).toBe(2)
  expect(positional.error().next).toEqual([
    "opencove node update --node Example --title 'New name'",
  ])
  const missing = fixture()
  expect(await run(['agent', 'kill'], missing.io)).toBe(2)
  expect(missing.error()).toEqual({
    code: 'cli.usage',
    retryable: false,
    message:
      '"opencove agent kill" is not a command. "opencove agent stop" closes an agent window and ends its process, like Close in the app. Nothing was changed.',
    hint: 'The next command shows its options.',
    next: ['opencove agent stop --help'],
  })
  const kill = fixture()
  expect(await run(['agent', 'kill', '--node', 'Reviewer'], kill.io)).toBe(2)
  expect(kill.error().next).toEqual([
    'opencove agent stop --node Reviewer --dry-run',
    'opencove agent stop --node Reviewer',
  ])
})

it.each([
  [
    ['space', 'delete', '--space', 'Review'],
    ['opencove space archive --space Review --dry-run', 'opencove space archive --space Review'],
  ],
  [
    ['space', 'rm', 'Review'],
    ['opencove space archive --space Review --dry-run', 'opencove space archive --space Review'],
  ],
  [
    ['project', 'rm', '--project', 'Demo'],
    ['opencove project remove --project Demo --dry-run', 'opencove project remove --project Demo'],
  ],
  [
    ['node', 'rm', '--node', 'Progress'],
    ['opencove node delete --node Progress --dry-run', 'opencove node delete --node Progress'],
  ],
  [
    ['terminal', 'kill', '--node', 'Shell T'],
    [
      "opencove terminal stop --node 'Shell T' --dry-run",
      "opencove terminal stop --node 'Shell T'",
    ],
  ],
  [
    ['node', 'resize', '--node', 'node-123', '--width', '400', '--height', '300'],
    ['opencove node update --node node-123 --width 400 --height 300'],
  ],
  [
    ['node', 'mv', '--node', 'node-123', '--to', 'Review'],
    ['opencove node move --node node-123 --to Review'],
  ],
  [['terminal', 'create', 'npm test', '--wait'], ["opencove terminal run 'npm test' --wait"]],
  [
    ['terminal', 'type', '--node', 'node-123', '--text', 'y'],
    ['opencove terminal send --node node-123 --text y'],
  ],
  [['settings', 'show'], ['opencove settings list']],
  [['settings', 'write', 'uiFontSize', '14'], ['opencove settings set uiFontSize 14']],
  [['config', 'get', 'uiFontSize'], ['opencove settings get uiFontSize']],
  [['plugin', 'remove', 'example'], ['opencove plugin uninstall example']],
  [['space', 'ls'], ['opencove space list']],
  [['node', 'describe', 'node-123'], ['opencove node get --node node-123']],
  [['space', 'new', '--name', 'Review'], ['opencove space create --name Review']],
])('carries the caller’s options into the redirect: %j', async (argv, next) => {
  // A read (settings show, space ls, node describe) runs as that line; a write is offered it.
  expect((await guessAnswer(argv)).next).toEqual(next)
})

it.each([
  ['agent', 'resume'],
  ['agent', 'reload'],
  ['agent', 'relaunch'],
  ['node', 'restart'],
  ['node', 'reload'],
])('sends "%s %s" to agent restart, which does it', async (noun, verb) => {
  const f = fixture()
  expect(await run([noun, verb, '--node', 'Reviewer'], f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  const error = f.error()
  expect(error.next).toEqual(['opencove agent restart --node Reviewer'])
  expect(error.message).toContain('"opencove agent restart"')
  expect(error.message).toContain('Nothing was changed.')
})

it.each([
  [
    ['terminal', 'input', '--node', 'x', '--keys', 'ctrl-c', '--keys', 'enter'],
    'opencove terminal send --node x --keys ctrl-c --keys enter',
    { options: { node: 'x', keys: ['ctrl-c', 'enter'] } },
  ],
  [
    ['node', 'rm', '--node', 'aaa', '--node', 'bbb'],
    'opencove node delete --node aaa --node bbb',
    { options: { node: ['aaa', 'bbb'] } },
  ],
  [
    ['node', 'mv', '--node', 'a', '--node', 'b', '--to', 'S'],
    'opencove node move --node a --node b --to S',
    { options: { node: ['a', 'b'], to: 'S' } },
  ],
  [
    ['task', 'new', 'Fix it', '--tag', 'a', '--tag', 'b'],
    "opencove node create task --requirement 'Fix it' --tag a --tag b",
    { options: { requirement: 'Fix it', tag: ['a', 'b'] } },
  ],
  [
    ['node', 'edit', 'abc', '--no-pinned'],
    'opencove node update --node abc --no-pinned',
    { options: { node: ['abc'], pinned: false } },
  ],
  [
    ['node', 'edit', 'abc', '--pinned', 'false'],
    'opencove node update --node abc --no-pinned',
    { options: { node: ['abc'], pinned: false } },
  ],
  [
    ['node', 'edit', 'abc', '--pinned', '--pretty'],
    'opencove node update --node abc --pinned --pretty',
    { options: { node: ['abc'], pinned: true, pretty: true } },
  ],
  [['terminal', 'create', '--space', 'S', '--', 'ls', '-la'], 'opencove terminal run --help', null],
  [['terminal', 'create', 'a', 'b'], 'opencove terminal run --help', null],
  [
    ['terminal', 'create', '--', '--version'],
    'opencove terminal run -- --version',
    { positionals: ['--version'] },
  ],
  [
    ['settings', 'write', 'k', '--', '-5'],
    'opencove settings set k -- -5',
    { positionals: ['k', '-5'] },
  ],
  [['node', 'edit', 'abc', '--bogus', '1'], 'opencove node update --help', null],
  [['node', 'edit', 'abc', '-x'], 'opencove node update --help', null],
])('builds a next that re-parses to the guess: %j', async (argv, next, parsed) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  // A removal comes back as its --dry-run preview first, then the command checked here.
  expect(f.error().next).toEqual(
    / (delete|stop) /.test(next) ? [`${next} --dry-run`, next] : [next],
  )
  if (parsed) {
    const words = shellSplit(next).slice(1)
    const command = resolveCommandPath(commands, words)!
    const result = await parseCommand(words, command, fixture({ OPENCOVE_ENV: '1' }).io)
    expect(result).toMatchObject(parsed)
  }
})

it.each([
  [['ls'], ['opencove tree']],
  [['list'], ['opencove tree']],
  [['ps'], ['opencove terminal list', 'opencove agent list']],
  [['run', 'npm test'], ["opencove terminal run 'npm test'"]],
  [['open', 'https://example.com'], ['opencove node create website --url https://example.com']],
  [['config'], ['opencove settings list']],
  [['config', 'get', 'uiFontSize'], ['opencove settings get uiFontSize']],
])('redirects the root-level guess %j to a runnable command', async (argv, next) => {
  // One read target (ls → tree, config → settings list) runs; several targets or a write answer.
  const answer = await guessAnswer(argv)
  expect(answer.next).toEqual(next)
  expect(answer.ran).toBe(['ls', 'list', 'config'].includes(argv[0]))
})

it('keeps "status" a real command', () => {
  expect(resolveCommandPath(commands, ['status'])?.path).toEqual(['status'])
})

it('offers every removal redirect as a --dry-run preview first, then the command', async () => {
  let checked = 0
  for (const redirect of commandRedirects) {
    for (const [index, target] of redirect.targets.entries()) {
      const command = targetOf(target.path)!
      if (!removes(command)) {
        continue
      }
      const selector = Object.entries(command.options ?? {}).find(([, spec]) => spec.selector)
      const argv = [...redirect.paths[0], ...(selector ? [`--${selector[0]}`, 'Progress'] : [])]
      const f = fixture()
      expect(await run(argv, f.io), argv.join(' ')).toBe(2)
      const next = f.error().next ?? []
      const offset = redirect.targets
        .slice(0, index)
        .reduce((n, t) => n + (removes(targetOf(t.path)!) ? 2 : 1), 0)
      const [preview, plain] = next.slice(offset, offset + 2)
      expect(preview, argv.join(' ')).toMatch(/ --dry-run$/)
      expect(plain, argv.join(' ')).toBe(preview.replace(/ --dry-run$/, ''))
      checked += 1
    }
  }
  expect(checked).toBeGreaterThanOrEqual(5)
})

it.each([['restore', '--node', 'Ideas'], ['undo'], ['node', 'undelete', 'Ideas']])(
  "an answer to %j keeps the caller's global options in next",
  async (...argv) => {
    const f = fixture()
    expect(await run(['--user-data', '/tmp/profile-b', ...argv], f.io)).toBe(2)
    expect(f.io.fetch).not.toHaveBeenCalled()
    expect(f.error().next).toEqual(['opencove activity list --user-data /tmp/profile-b'])
  },
)

it.each([
  [['undo'], 'There is no undo command.'],
  [['restore'], 'A deleted node is not kept.'],
  [['undelete', 'Progress'], 'A deleted node is not kept.'],
  [['node', 'restore', 'Progress'], 'printed its data, frame and Space'],
  [['node', 'undelete', '--node', 'node-123'], 'shows what was deleted when'],
  [['logs'], 'a terminal\'s output is "opencove terminal read"'],
  [['history'], 'an agent\'s replies are "opencove agent read"'],
])(
  'answers %j with its explanation instead of running the command it names',
  async (argv, said) => {
    const f = fixture()
    expect(await run(argv, f.io)).toBe(2)
    expect(f.io.fetch).not.toHaveBeenCalled()
    expect(f.error().message).toContain(said)
    expect(f.error().next).toEqual(['opencove activity list'])
  },
)

/** Run a guess that must be refused before connecting and return its error. */
async function guessError(argv: string[]) {
  const answer = await guessAnswer(argv)
  expect(answer.ran, `${argv.join(' ')} ran ${answer.next[0]}`).toBe(false)
  return answer
}

/** The command path the first next line names, a runnable command or that command's help. */
function firstPath(next: readonly string[] | undefined) {
  const words = shellSplit(next?.[0] ?? '').slice(1)
  return words.at(-1) === '--help' ? words.slice(0, -1) : resolveCommandPath(commands, words)?.path
}

const nouns = [...new Set(commands.filter(c => c.path.length > 1).map(c => c.path[0]))]

it('answers every "<verb> <noun>" of the registry with "<noun> <verb>", singular or plural', async () => {
  let checked = 0
  for (const command of commands.filter(c => c.path.length >= 2)) {
    const [noun, verb, ...rest] = command.path
    // A verb that is itself a command ("status") or a group keeps its own meaning.
    if (knownGroupDepth(commands, [verb]) > 0 || nouns.includes(verb)) {
      continue
    }
    for (const spelled of [noun, pluralOf(noun)].filter(w => w !== undefined)) {
      const error = await guessAnswer([verb, spelled, ...rest])
      if (!error.ran) {
        expect(error.message, `${verb} ${spelled}`).toContain(
          `"opencove ${[verb, spelled, ...rest].join(' ')}" is not a command. Commands are "opencove <noun> <verb>":`,
        )
        expect(error.message).toContain('Nothing was changed.')
      }
      expect(firstPath(error.next), `${verb} ${spelled}: ${error.next?.[0]}`).toEqual(command.path)
      checked += 1
    }
  }
  expect(checked).toBeGreaterThan(80)
})

it.each([
  [['get', 'node', 'Progress'], ['opencove node get --node Progress']],
  [
    ['delete', 'node', 'Scratch'],
    ['opencove node delete --node Scratch --dry-run', 'opencove node delete --node Scratch'],
  ],
  [['create', 'note', '--text', 'hi'], ['opencove node create note --text hi']],
  [['list', 'tasks'], ['opencove task list']],
  [['describe', 'node', 'Progress'], ['opencove node get --node Progress']],
  [
    ['rm', 'node', 'Scratch', '--pretty'],
    [
      'opencove node delete --node Scratch --pretty --dry-run',
      'opencove node delete --node Scratch --pretty',
    ],
  ],
  [['nodes', 'list', '--kind', 'note'], ['opencove node list --kind note']],
  [['tasks', 'get', 'Review'], ['opencove task get --node Review']],
])('reorders the guess %j into "<noun> <verb>"', async (argv, next) => {
  const answer = await guessAnswer(argv)
  expect(answer.next).toEqual(next)
  // A read runs as the reordered line; a write is refused with the rule.
  if (answer.ran) {
    expect(next).toHaveLength(1)
  } else {
    expect(answer.message).toMatch(/Commands are "opencove <noun> <verb>":|Nouns are singular:/)
  }
})

it('runs a plural noun as its list only with options the list takes; else names the others', async () => {
  let checked = 0
  for (const noun of nouns) {
    const plural = pluralOf(noun)
    if (!plural || !find([noun, 'list'])) {
      continue
    }
    // A list only reads: the plural runs it.
    expect(await guessAnswer([plural])).toMatchObject({
      ran: true,
      next: [`opencove ${noun} list`],
    })
    expect(await guessAnswer([plural, '--limit', '5'])).toMatchObject({
      ran: true,
      next: [`opencove ${noun} list --limit 5`],
    })
    // An option the list does not take would widen the read silently: nothing runs.
    expect(await guessAnswer([plural, '--limit', '5', '--bogus', 'x', '--no-other'])).toMatchObject(
      {
        ran: false,
        message: expect.stringContaining(
          `"opencove ${noun} list" takes no --bogus, --no-other; the next command leaves them out.`,
        ),
        next: [`opencove ${noun} list --limit 5`],
      },
    )
    checked += 1
  }
  expect(checked).toBeGreaterThanOrEqual(10)
})

it('sends a kind noun’s missing node verbs to the node command built from the caller’s words', async () => {
  const kinds = nouns.filter(noun => find(['node', 'create', noun]))
  expect(kinds).toEqual(expect.arrayContaining(['note', 'task', 'terminal', 'agent', 'website']))
  let checked = 0
  for (const kind of kinds) {
    for (const command of commands.filter(c => c.path.length === 2 && c.path[0] === 'node')) {
      const argv = [kind, command.path[1], 'Progress']
      // The kind's own verb, or a more specific curated answer (agent delete → agent stop), wins.
      if (find([kind, command.path[1]]) || ['agent delete'].includes(argv.slice(0, 2).join(' '))) {
        continue
      }
      const error = await guessError(argv)
      expect(error.message, argv.join(' ')).toMatch(
        new RegExp(`^"opencove ${kind} \\w+" is not a command\\. An? ${kind} is a node:`),
      )
      expect(firstPath(error.next), argv.join(' ')).toEqual(command.path)
      checked += 1
    }
  }
  expect(checked).toBeGreaterThanOrEqual(10)
})

it.each([
  [
    ['note', 'delete', 'Scratch'],
    ['opencove node delete --node Scratch --dry-run', 'opencove node delete --node Scratch'],
  ],
  [
    ['task', 'delete', 'Fix login'],
    [
      "opencove node delete --node 'Fix login' --dry-run",
      "opencove node delete --node 'Fix login'",
    ],
  ],
  [
    ['note', 'move', 'Progress', '--to', 'Review'],
    ['opencove node move --node Progress --to Review'],
  ],
  [
    ['task', 'rename', 'Fix login', 'Fix signin'],
    ["opencove node update --node 'Fix login' --title 'Fix signin'"],
  ],
  [['note', 'add', '--text', 'x'], ['opencove node create note --text x']],
  [['task', 'add', 'Fix it'], ["opencove node create task --requirement 'Fix it'"]],
  [
    ['terminal', 'rm', 'Shell'],
    ['opencove node delete --node Shell --dry-run', 'opencove node delete --node Shell'],
  ],
  [
    ['website', 'close', 'Docs'],
    ['opencove node delete --node Docs --dry-run', 'opencove node delete --node Docs'],
  ],
  [
    ['website', 'open', 'https://example.com'],
    ['opencove node create website --url https://example.com'],
  ],
  [
    ['agent', 'rm', 'Reviewer'],
    ['opencove agent stop --node Reviewer --dry-run', 'opencove agent stop --node Reviewer'],
  ],
  [
    ['rm', 'X'],
    ['opencove node delete --node X --dry-run', 'opencove node delete --node X'],
  ],
  [
    ['del', 'X'],
    ['opencove node delete --node X --dry-run', 'opencove node delete --node X'],
  ],
  [['exec', 'npm test'], ["opencove terminal run 'npm test'"]],
  [['find', 'login', 'bug'], ["opencove search 'login bug'"]],
  [['grep', 'login'], ['opencove search login']],
  [['node', 'find', 'login'], ['opencove search login']],
  [['note', 'search', 'login'], ['opencove search login --kind note']],
  [['task', 'search', 'login'], ['opencove search login --kind task']],
  [['focus', 'X'], ['opencove canvas focus node --node X']],
  [['tidy'], ['opencove canvas arrange --dry-run', 'opencove canvas arrange']],
  [
    ['canvas', 'organize'],
    ['opencove canvas arrange --dry-run', 'opencove canvas arrange'],
  ],
  [['logs'], ['opencove activity list']],
  [['undo'], ['opencove activity list']],
  [['node', 'restore', 'Progress'], ['opencove activity list']],
  [['version'], ['opencove --version']],
  [['cat', 'X'], ['opencove node get --node X']],
  [['open', 'https://example.com'], ['opencove node create website --url https://example.com']],
  [['open', 'localhost:3000'], ['opencove node create website --url localhost:3000']],
  [['open', 'notes.txt'], ['opencove node create document notes.txt']],
  [['task', 'start', 'X'], ['opencove task run --task X']],
  [['task', 'close', 'X'], ['opencove task done --node X']],
  [['task', 'assign', 'X', 'Reviewer'], ['opencove task claim --task X --agent Reviewer']],
  [['agent', 'run', 'fix it'], ["opencove node create agent --prompt 'fix it'"]],
  [['agent', 'ask', 'Reviewer', 'hello'], ['opencove agent prompt --node Reviewer --text hello']],
  [['terminal', 'start', 'npm test'], ["opencove terminal run 'npm test'"]],
  [['space', 'resize', 'X', '--width', '800'], ['opencove space update --space X --width 800']],
  [['note', 'set', 'X', 'hello'], ['opencove note update --node X --text hello']],
  [['node', 'clone', 'X'], ['opencove node copy --node X']],
  [['note', 'duplicate', 'X'], ['opencove node copy --node X']],
  // "cat" on something that prints is its output, not its state.
  [['terminal', 'cat', 'Shell'], ['opencove terminal read --node Shell']],
  [['terminal', 'logs', 'Shell'], ['opencove terminal read --node Shell']],
  [['agent', 'cat', 'Helper'], ['opencove agent read --node Helper']],
  [['fs', 'cat', './README.md'], ['opencove fs read ./README.md']],
  [['note', 'cat', 'Progress'], ['opencove note get --node Progress']],
])('lands the guess %j on the real command', async (argv, next) => {
  const answer = await guessAnswer(argv)
  expect(answer.next).toEqual(next)
  if (!answer.ran) {
    expect(answer.message).toMatch(/is not a command\. .* Nothing was changed\.$/)
  }
})

it.each([
  [
    ['node', 'create', 'file', 'README.md', '--near', 'Progress'],
    ['opencove node create document README.md --near Progress'],
  ],
  [['node', 'create', 'markdown', 'README.md'], ['opencove node create document README.md']],
  [['node', 'create', 'image', 'diagram.png'], ['opencove node create document diagram.png']],
  [['node', 'create', 'screenshot', 'shot.png'], ['opencove node create document shot.png']],
  [['node', 'create', 'dir', 'src'], ['opencove node create folder src']],
  [['node', 'create', 'directory', 'src'], ['opencove node create folder src']],
  [
    ['node', 'create', 'browser', 'https://example.com'],
    ['opencove node create website --url https://example.com'],
  ],
  [
    ['node', 'create', 'web', 'example.com/docs'],
    ['opencove node create website --url example.com/docs'],
  ],
  [
    ['node', 'create', 'site', '--url', 'https://example.com', '--title', 'Docs'],
    ['opencove node create website --url https://example.com --title Docs'],
  ],
  [['node', 'create', 'shell'], ['opencove node create terminal']],
  [['node', 'create', 'console', '--title', 'Dev'], ['opencove node create terminal --title Dev']],
  [['node', 'create', 'run', 'pnpm', 'test'], ["opencove terminal run 'pnpm test'"]],
  [['node', 'create', 'cmd'], ['opencove node create terminal']],
  [
    ['node', 'create', 'todo', 'Fix login'],
    ["opencove node create task --requirement 'Fix login'"],
  ],
  [
    ['node', 'create', 'ticket', '--requirement', 'Fix login', '--title', 'Login'],
    ["opencove node create task --requirement 'Fix login' --title Login"],
  ],
  [['node', 'create', 'sticky', '--text', 'hi'], ['opencove node create note --text hi']],
  [['node', 'create', 'memo', 'Build green'], ["opencove node create note --text 'Build green'"]],
  [['node', 'create', 'space', '--name', 'Review'], ['opencove space create --name Review']],
  [['node', 'create', 'group', 'Review'], ['opencove space create --name Review']],
])(
  'answers the kind synonym %j with the real create command, never running it',
  async (argv, next) => {
    const answer = await guessError(argv)
    expect(answer.next).toEqual(next)
    expect(answer.message).toMatch(
      /^"opencove node create \w+" is not a command\. .* Nothing was changed\.$/,
    )
    for (const line of next) {
      const words = shellSplit(line).slice(1)
      const command = resolveCommandPath(commands, words)
      expect(command, line).toBeDefined()
      await expect(
        parseCommand(words, command!, fixture({ OPENCOVE_ENV: '1' }).io),
        line,
      ).resolves.toBeDefined()
    }
  },
)

it('says a document window shows image files for image-like words only', async () => {
  expect((await guessError(['node', 'create', 'photo', 'a.png'])).message).toContain(
    'image files too',
  )
  expect((await guessError(['node', 'create', 'file', 'a.md'])).message).not.toContain('image')
  // A word outside the table keeps the plain answer.
  expect((await guessError(['node', 'create', 'widget'])).next).toEqual([
    'opencove node create --help',
  ])
})

it('opens a URL as a website, a directory as a folder and anything else as a document', async () => {
  const root = mkdtempSync(join(tmpdir(), 'opencove-open-'))
  const folder = join(root, 'src')
  const file = join(root, 'README.md')
  mkdirSync(folder)
  writeFileSync(file, 'text')
  expect((await guessError(['open', folder])).next).toEqual([
    `opencove node create folder ${folder}`,
  ])
  expect((await guessError(['open', file])).next).toEqual([`opencove node create document ${file}`])
  expect((await guessError(['open', 'http://example.com/a'])).next).toEqual([
    'opencove node create website --url http://example.com/a',
  ])
  expect((await guessError(['open', '--url', 'example.com'])).next).toEqual([
    'opencove node create website --url example.com',
  ])
  // A UNC or device path is never stat'ed (on Windows that contacts the host): both answers.
  for (const path of ['\\\\host\\share', '\\\\?\\C:\\src', '//host/share']) {
    const next = (await guessError(['open', path])).next ?? []
    expect(next, path).toHaveLength(2)
    expect(next[0], path).toMatch(/^opencove node create folder /)
    expect(next[1], path).toMatch(/^opencove node create document /)
  }
})

it('suggests a near name only when it is plausible', async () => {
  expect(plausibleNames('rm', ['fs', 'tree'])).toEqual([])
  expect(plausibleNames('get', ['agent', 'set'])).toEqual(['set'])
  expect(plausibleNames('ta', ['tree', 'task'])).toEqual(['task'])
  expect(plausibleNames('serch', ['search', 'session'])).toEqual(['search'])
  expect(plausibleNames('versio', ['session'], () => true)).toEqual([])
  for (const word of ['frobnicate', 'xyzzy', 'bogus']) {
    const error = await guessError([word])
    expect(error.hint ?? '', word).not.toContain('Did you mean')
    expect(error.next).toEqual(['opencove --help'])
  }
  expect((await guessError(['nod'])).next).toEqual(['opencove node --help'])
  expect((await guessError(['node', 'creat'])).next).toEqual(['opencove node create --help'])
})

it('suggests an Advanced command only within one edit', async () => {
  const f = fixture()
  expect(await run(['--help'], f.io)).toBe(0)
  const advanced = /^Advanced: (.*)$/m.exec(f.out())![1].split(', ')
  expect(advanced).toContain('session')
  for (const name of advanced) {
    const oneEdit = `${name}x`
    expect((await guessError([oneEdit])).next, oneEdit).toEqual([`opencove ${name} --help`])
    const twoEdits = `${name}xy`
    expect((await guessError([twoEdits])).next ?? [], twoEdits).not.toContain(
      `opencove ${name} --help`,
    )
  }
})

it('answers every verb of the registry typed without its noun with "<noun> <verb>"', async () => {
  let checked = 0
  const verbs = new Set(commands.filter(c => c.path.length >= 2).map(c => c.path[1]))
  for (const verb of verbs) {
    // A verb that is a command, a group, a noun or a curated root redirect keeps that meaning.
    if (
      knownGroupDepth(commands, [verb]) > 0 ||
      nouns.some(noun => verb === noun || verb === pluralOf(noun)) ||
      redirectFor(commands, [verb])
    ) {
      continue
    }
    for (const argv of [[verb], [verb, 'Progress']]) {
      const error = await guessError(argv)
      expect(error.message, argv.join(' ')).toMatch(
        new RegExp(
          `^"opencove ${verb}" is not a command\\. Commands are "opencove <noun> <verb>": .* Nothing was changed\\.$`,
        ),
      )
      expect(error.next?.length, argv.join(' ')).toBeGreaterThan(0)
      for (const line of error.next ?? []) {
        const words = shellSplit(line).slice(1)
        if (words.at(-1) === '--help') {
          const path = words.slice(0, -1)
          expect(knownGroupDepth(commands, path), line).toBe(path.length)
          continue
        }
        const command = resolveCommandPath(commands, words)
        expect(command, line).toBeDefined()
        await expect(
          parseCommand(words, command!, fixture({ OPENCOVE_ENV: '1' }).io),
          line,
        ).resolves.toBeDefined()
      }
      checked += 1
    }
  }
  expect(checked).toBeGreaterThan(40)
})

it.each([
  [['get', 'Progress'], ['opencove node get --node Progress']],
  [
    ['read', 'Progress'],
    [
      'opencove node get --node Progress',
      'opencove agent read --node Progress',
      'opencove terminal read --node Progress',
    ],
  ],
  [['info'], ['opencove node get --help']],
  [['mv', 'Progress', 'Review'], ['opencove node move --node Progress --to Review']],
  [['prompt', 'Helper', 'do x'], ["opencove agent prompt 'do x' --node Helper"]],
  [['ask', 'Helper', 'what'], ['opencove agent prompt --node Helper --text what']],
  [['tell', 'Helper', 'hi'], ['opencove agent prompt --node Helper --text hi']],
  [
    ['wait', 'Helper'],
    ['opencove agent wait --node Helper', 'opencove terminal wait --node Helper'],
  ],
  [
    ['close', 'Tests'],
    ['opencove node delete --node Tests --dry-run', 'opencove node delete --node Tests'],
  ],
  [
    ['stop', 'Helper'],
    [
      'opencove agent stop --node Helper --dry-run',
      'opencove agent stop --node Helper',
      'opencove terminal stop --node Helper --dry-run',
      'opencove terminal stop --node Helper',
    ],
  ],
  [['update', 'Progress', '--title', 'X'], ['opencove node update --node Progress --title X']],
  [['rename', 'Progress', 'Done'], ['opencove node update --node Progress --title Done']],
  [['install', 'example'], ['opencove plugin install example']],
])('answers the bare verb %j under its noun', async (argv, next) => {
  const error = await guessError(argv)
  expect(error.next).toEqual(next)
  expect(error.message).toContain(
    `"opencove ${argv[0]}" is not a command. Commands are "opencove <noun> <verb>":`,
  )
})

it('names which noun each answer of a bare verb is for', async () => {
  expect((await guessError(['wait', 'Helper'])).message).toBe(
    '"opencove wait" is not a command. Commands are "opencove <noun> <verb>": agents: "opencove agent wait"; terminals: "opencove terminal wait". Nothing was changed.',
  )
  // "read" is another name for "node get", and the verb itself for an agent's reply and a terminal's output.
  expect((await guessError(['read', 'Tests'])).message).toBe(
    '"opencove read" is not a command. Commands are "opencove <noun> <verb>": nodes: "opencove node get"; agents: "opencove agent read"; terminals: "opencove terminal read". Nothing was changed.',
  )
  // Each answer is labelled by the noun of the command it names, not the redirect it came from.
  expect((await guessError(['restart', 'Helper'])).message).toContain(
    'agents: "opencove agent restart"',
  )
  expect((await guessError(['restart', 'Helper'])).message).not.toContain('nodes:')
})

it('keeps the nearest-name suggestion for a typo of a real root command', async () => {
  for (const [typo, name] of [
    ['serach', 'search'],
    ['whoam', 'whoami'],
  ]) {
    const error = await guessError([typo, 'foo'])
    expect(error.hint, typo).toContain(`Did you mean "${name}"?`)
    expect(error.next).toEqual([`opencove ${name} --help`])
  }
})

it.each([
  [['note', 'read', 'X'], ['opencove note get --node X']],
  [['task', 'read', 'X'], ['opencove task get --node X']],
  [['node', 'read', 'X'], ['opencove node get --node X']],
  [['node', 'cat', 'X'], ['opencove node get --node X']],
  [['node', 'show', 'X'], ['opencove node get --node X']],
  [['node', 'describe', 'X'], ['opencove node get --node X']],
  [['node', 'mv', 'Progress', 'Review'], ['opencove node move --node Progress --to Review']],
  [['space', 'open', 'X'], ['opencove canvas focus space --space X']],
  [['space', 'focus', 'X'], ['opencove canvas focus space --space X']],
  [['space', 'show', 'X'], ['opencove space get --space X']],
  [['note', 'goto', 'X'], ['opencove canvas focus node --node X']],
  [['goto', 'X'], ['opencove canvas focus node --node X']],
  [['go', 'X'], ['opencove canvas focus node --node X']],
])('reads the verb synonym %j as the noun’s own verb', async (argv, next) => {
  expect((await guessAnswer(argv)).next).toEqual(next)
})

it.each([
  [['tasks'], ['task', '--help']],
  [
    ['nodes', 'list'],
    ['node', 'list', '--help'],
  ],
])('prints for "help %j" what the singular noun prints', async (typed, same) => {
  const viaPlural = fixture()
  const viaSingular = fixture()
  expect(await run(['help', ...typed], viaPlural.io)).toBe(0)
  expect(await run(same, viaSingular.io)).toBe(0)
  expect(viaPlural.out()).toBe(viaSingular.out())
  expect(viaPlural.out()).not.toBe('')
})

it('reads the word after canvas focus as a name; the group alone and other groups keep answers', async () => {
  const f = fixture()
  // "canvas focus Docs" is the by-name command (cliCanvasFocus.spec.ts): no kind word needed.
  expect(resolveCommandPath(commands, ['canvas', 'focus', 'Docs'])?.path).toEqual([
    'canvas',
    'focus',
  ])
  expect(f.io.fetch).not.toHaveBeenCalled()
  // The group alone and other groups keep their answers.
  const alone = fixture()
  expect(await run(['canvas', 'focus'], alone.io)).toBe(2)
  expect(alone.error().message).toBe(
    '"opencove canvas focus" needs a node or Space name, or a command: node, space.',
  )
  const other = fixture()
  expect(await run(['agent', 'history', 'Helper'], other.io)).toBe(2)
  expect(other.error().next).toEqual(['opencove agent history --help'])
})

it.each([
  [['canvas', 'focus', 'nod', 'Docs'], 'node', ['opencove canvas focus node --node Docs']],
  [['canvas', 'focus', 'note', 'Docs'], 'node', ['opencove canvas focus node --node Docs']],
  [['canvas', 'focus', 'spac', 'Docs'], 'space', ['opencove canvas focus space --space Docs']],
])('reads %j as a kind typo and keeps the target word', async (argv, kind, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error().message).toBe(
    `"opencove canvas focus ${argv[2]}" is not a command: the kind is "${kind}". Nothing was changed.`,
  )
  expect(f.error().next).toEqual(next)
})

it('says what canvas focus --node ran without claiming canvas focus does not exist', async () => {
  const f = fixture()
  await run(['canvas', 'focus', '--node', 'Progress'], f.io)
  expect(f.stderr()).toContain('Ran "opencove canvas focus node" (the option names the kind).')
  expect(f.stderr()).not.toContain('there is no')
})

it.each([
  [['open', 'terminal']],
  [['new', 'terminal']],
  [['terminal', 'open']],
  [['terminal', 'new']],
  [['terminal', 'create']],
])(
  'names both terminal commands for %j and leads with the shell when no command was given',
  async argv => {
    const answer = await guessError(argv)
    expect(answer.message).toContain('"opencove node create terminal"')
    expect(answer.message).toContain('"opencove terminal run"')
    expect(answer.next?.[0]).toBe('opencove node create terminal')
  },
)

it.each([
  [['terminal', 'open', 'npm test'], "opencove terminal run 'npm test'"],
  [['open', 'terminal', 'npm test'], "opencove terminal run 'npm test'"],
  [['new', 'terminal', 'npm test'], "opencove terminal run 'npm test'"],
])('leads with terminal run when the caller gave a command: %j', async (argv, first) => {
  const answer = await guessError(argv)
  expect(answer.message).toContain('"opencove node create terminal"')
  expect(answer.next?.[0]).toBe(first)
})
