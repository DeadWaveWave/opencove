// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'
import { commands } from '../../../src/app/cli/commands'
import { help } from '../../../src/app/cli/core/help'
const groups = [
  'project',
  'space',
  'agent',
  'node',
  'worker',
  'runtime',
  'endpoint',
  'mount',
  'fs',
  'worktree',
  'session',
  'pty',
  'plugin',
]

function fixture(tty = false) {
  let stdout = '',
    stderr = ''
  const io: CliIo = {
    stdout: {
      write: s => {
        stdout += s
      },
    },
    stderr: {
      isTTY: tty,
      write: s => {
        stderr += s
      },
    },
    env: {},
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => {
      throw Error('ENOENT')
    }),
    readStdinText: vi.fn(async () => ''),
    defaultProfiles: () => ({
      primary: '/tmp/opencove-test/profile-a',
      others: ['/tmp/opencove-test/profile-b'],
    }),
  }
  return { io, out: () => stdout, err: () => stderr }
}
it.each(groups)('lists real %s subcommands offline', async group => {
  const f = fixture()
  expect(await run([group, '--help'], f.io)).toBe(0)
  for (const { path, summary } of commands.filter(c => c.path[0] === group)) {
    expect(f.out()).toContain(path[1])
    if (path.length === 2) {
      expect(f.out()).toContain(summary)
    }
  }
  expect(f.out()).toMatchSnapshot()
  expect(f.out()).not.toContain('(legacy)')
  expect(f.out()).not.toContain('--timeout')
  expect(f.out()).toMatch(/\nLeaf help: opencove .* More: opencove help .*options\n$/)
  expect(f.io.fetch).not.toHaveBeenCalled()
  expect(f.io.readTextFile).not.toHaveBeenCalled()
})
it.each([false, true])('error golden texts (TTY=%s)', async tty => {
  const texts: Record<string, string> = {}
  for (const [name, args] of [
    ['unknown option', ['node', 'list', '--frobnicate']],
    ['missing required option', ['node', 'create', 'note']],
    ['not running', ['project', 'list']],
    // A guessed read ("nodes list") runs now; a guessed write keeps the redirect answer.
    ['unknown command', ['nodes', 'rm', 'Progress']],
  ] as const) {
    const f = fixture(tty)
    // Each fixture must finish before checking the next captured error.
    const code = await run([...args], f.io)
    expect(code).toBe(name === 'not running' ? 3 : 2)
    expect(f.out()).toBe('')
    expect(f.io.fetch).not.toHaveBeenCalled()
    expect(f.err()).not.toContain('To specify a positional argument')
    texts[name] = f.err()
  }
  expect(texts).toMatchSnapshot()
})
it.each([
  ['--spaec', 'use --space.'],
  ['--space-n', 'use --space-name.'],
  ['--frobnicate', undefined],
])('bounds option suggestions for %s', async (flag, suggestion) => {
  const f = fixture()
  expect(await run(['node', 'list', flag!, 'Main'], f.io)).toBe(2)
  const error = JSON.parse(f.err()).error
  if (suggestion) {
    // One plausible option is named in the message, with the corrected command in next.
    expect(error.message).toContain(suggestion)
    expect(error.next).toEqual([`opencove node list ${suggestion.slice(4, -1)} Main`])
  } else {
    expect(error.hint).not.toContain('Did you mean')
    // The help command is a next command, never hint prose.
    expect(error.next).toEqual(['opencove node list --help'])
  }
  expect(error.hint).not.toContain('opencove')
})
it('answers a corrected option that still lacks its value with that refusal, never a next that fails', async () => {
  const f = fixture()
  expect(await run(['node', 'list', '--spaec'], f.io)).toBe(2)
  const error = JSON.parse(f.err()).error
  expect(error.message).toBe(
    'Invalid or missing value for option --space for "opencove node list".',
  )
  expect(error.hint).toBe(
    'After the corrections already made (use --space), this is what still stops your command. The next command lists its options.',
  )
  expect(error.next).toEqual(['opencove node list --help'])
})
it('does not suggest unrelated commands', async () => {
  const f = fixture()
  expect(await run(['frobnicate'], f.io)).toBe(2)
  expect(f.err()).not.toContain('Did you mean')
  expect(f.err()).toContain('opencove --help')
})
it('reports a missing scalar option in command context', async () => {
  const f = fixture()
  expect(await run(['space', 'get'], f.io)).toBe(2)
  expect(JSON.parse(f.err()).error.message).toBe(
    'Missing required option --space for "opencove space get".',
  )
})
it('reports only the explicitly searched profile', async () => {
  const f = fixture()
  expect(await run(['project', 'list', '--user-data', '/tmp/opencove-test/selected'], f.io)).toBe(3)
  expect(JSON.parse(f.err()).error.details).toEqual({
    profiles: ['/tmp/opencove-test/selected'],
    running: [],
  })
})
it('distinguishes an unreachable explicit endpoint', async () => {
  const f = fixture()
  f.io.fetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
  expect(
    await run(['ping', '--endpoint', 'http://localhost:1234', '--token', 'secret'], f.io),
  ).toBe(3)
  expect(JSON.parse(f.err()).error.message).toBe(
    'OpenCove endpoint http://localhost:1234 is unreachable.',
  )
  expect(f.err()).not.toContain('secret')
  expect(f.io.readTextFile).not.toHaveBeenCalled()
})
it('shows required options and positional arguments in command usage', async () => {
  const f = fixture()
  expect(await run(['api', 'schema', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain('Usage: opencove api schema <operation-id> [options]')
  const g = fixture()
  expect(await run(['space', 'get', '--help'], g.io)).toBe(0)
  expect(g.out()).toContain('Usage: opencove space get [--space <selector>] [options]')
  expect(g.out()).toContain('(required outside OpenCove)')
  expect(g.out()).not.toContain('(required)')
  expect(g.out()).toMatchSnapshot()
})
it('keeps required options without a self default mandatory in help', async () => {
  const f = fixture()
  expect(await run(['node', 'get', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain('Usage: opencove node get --node <selector> [options]')
  expect(f.out()).toContain('(required)')
  expect(f.out()).not.toContain('(required outside OpenCove)')
})
it('renders defaultable target space groups as optional and preserves mandatory groups', async () => {
  const f = fixture()
  expect(await run(['node', 'create', 'note', '--help'], f.io)).toBe(0)
  expect(f.out()).toContain(
    'Usage: opencove node create note [--near|--root-canvas|--space <selector>] [options]',
  )
  // The container choices are ordinary options; the rule lives in "opencove help placement".
  expect(f.out()).toContain('--root-canvas             On the root canvas, outside every Space')
  expect(f.out()).toContain('--space <selector>        Target Space (default: your current Space)')
  expect(f.out()).toContain('More: opencove help selectors | placement |')
  const placement = fixture()
  expect(await run(['help', 'placement'], placement.io)).toBe(0)
  expect(placement.out()).toContain(
    'your current Space, or the root canvas when you are outside every Space',
  )
  const command = commands.find(candidate => candidate.path.join(' ') === 'canvas focus space')!
  const withoutDefault = {
    ...command,
    options: { ...command.options, space: { ...command.options!.space, defaultSelf: false } },
  }
  const text = help([withoutDefault], command.path)
  expect(text).toContain(
    'Usage: opencove canvas focus space (--space <selector> | --space-name <name> | --worker ...) [options]',
  )
  expect(text).toContain('--space-name <name>')
})
it('documents the supported browser modes and task priorities', async () => {
  const website = fixture()
  const task = fixture()
  await Promise.all([
    run(['node', 'create', 'website', '--help'], website.io),
    run(['node', 'create', 'task', '--help'], task.io),
  ])
  expect(website.out()).toContain('--session-mode <shared|incognito|profile>')
  expect(task.out()).toContain('--priority <low|medium|high|urgent>')
})

it.each([
  ['space', 'create'],
  ['space', 'update'],
  ['project', 'add'],
  ['agent', 'stop'],
  ['node', 'update', 'agent'],
  ['node', 'update', 'terminal'],
])('documents named-window commands offline: %j', async (...path) => {
  const f = fixture()
  expect(await run([...path, '--help'], f.io)).toBe(0)
  expect(f.out()).toMatchSnapshot()
  expect(f.io.fetch).not.toHaveBeenCalled()
})
