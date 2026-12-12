// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
import { allRedirects } from '../../../src/app/cli/core/commandRedirects'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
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
  return { io, error: () => JSON.parse(stderr).error as { message: string; next?: string[] } }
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

it('points every redirect at a real command and never shadows one', () => {
  for (const redirect of commandRedirects) {
    expect(redirect.message.endsWith('.')).toBe(true)
    for (const target of redirect.targets) {
      expect(find(target.path), target.path.join(' ')).toBeDefined()
      for (const name of [...Object.keys(target.from ?? {}), ...(target.needs ?? [])]) {
        expect(
          find(target.path)!.options?.[name],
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
        const command = find(target.path)!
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
        ...redirect.targets.map(
          target => find(target.path)!.positionals?.filter(p => p.required).length ?? 0,
        ),
      )
      const argv = [
        ...guess,
        ...Array.from({ length: positionals }, () => 'Sample word'),
        ...[...given].flatMap(([name, value]) => [`--${name}`, value]),
      ]
      const f = fixture()
      expect(await run(argv, f.io), argv.join(' ')).toBe(2)
      expect(f.io.fetch).not.toHaveBeenCalled()
      const { message, next } = f.error()
      expect(message).toContain(`"opencove ${guess.join(' ')}" is not a command.`)
      expect(message).toContain('Nothing was changed.')
      // A removal target is offered twice: its --dry-run preview first, then the command.
      expect(next ?? []).toHaveLength(
        redirect.targets.reduce((n, t) => n + (removes(find(t.path)!) ? 2 : 1), 0),
      )
      for (const line of next ?? []) {
        expect(line, line).not.toMatch(/--help$/)
        const [program, ...words] = shellSplit(line)
        expect(program).toBe('opencove')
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
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.error().next).toEqual(next)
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
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.error().next).toEqual(next)
})

it('keeps "status" a real command', () => {
  expect(resolveCommandPath(commands, ['status'])?.path).toEqual(['status'])
})

it('offers every removal redirect as a --dry-run preview first, then the command', async () => {
  let checked = 0
  for (const redirect of commandRedirects) {
    for (const [index, target] of redirect.targets.entries()) {
      const command = find(target.path)!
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
        .reduce((n, t) => n + (removes(find(t.path)!) ? 2 : 1), 0)
      const [preview, plain] = next.slice(offset, offset + 2)
      expect(preview, argv.join(' ')).toMatch(/ --dry-run$/)
      expect(plain, argv.join(' ')).toBe(preview.replace(/ --dry-run$/, ''))
      checked += 1
    }
  }
  expect(checked).toBeGreaterThanOrEqual(5)
})
