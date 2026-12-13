// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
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
  return {
    io,
    error: () => JSON.parse(stderr).error as { message: string; hint?: string; next?: string[] },
  }
}

const inside = { OPENCOVE_ENV: '1' }
const parseInside = (argv: string[]) =>
  parseCommand(argv, resolveCommandPath(commands, argv)!, fixture(inside).io)

it('keeps the --space @self default when worktree create checks out a branch', async () => {
  const parsed = await parseInside(['worktree', 'create', '--branch', 'feature/login'])
  expect(parsed.options).toMatchObject({ branch: 'feature/login', space: '@self' })
  // Beside --worker, --branch still locates a Space instead of defaulting to the caller's.
  const located = await parseInside(['node', 'list', '--worker', 'w', '--branch', 'main'])
  expect(located.options.space).toBeUndefined()
})

it('lets -q win over --json, and names only flags the caller typed', async () => {
  const parsed = await parseInside(['terminal', 'run', 'ls', '-q', '--json'])
  expect(parsed.options).toMatchObject({ quiet: true })
  expect(parsed.options.output).toBeUndefined()
  await expect(parseInside(['terminal', 'run', 'ls', '-q', '-o', 'json'])).rejects.toThrow(
    'Cannot use --quiet and --output together',
  )
})

it('reads "settings set <key> --json true" as the JSON value true', async () => {
  const parsed = await parseInside(['settings', 'set', 'someFlag', '--json', 'true'])
  expect(parsed.options.json).toBe(true)
  expect(parsed.positionals).toEqual(['someFlag', 'true'])
})

it('reads a negative number as a positional value', async () => {
  const parsed = await parseInside(['plugin', 'prefs', 'set', 'p', 'k', '-5'])
  expect(parsed.positionals).toEqual(['p', 'k', '-5'])
  const settings = await parseInside(['settings', 'set', 'uiFontSize', '-1.5'])
  expect(settings.positionals).toEqual(['uiFontSize', '-1.5'])
})

it.each([
  [['space', 'create', '--title', 'Review'], '--name', ['opencove space create --name Review']],
  [
    // With its required --space: a next with a missing option would not parse.
    ['node', 'create', 'note', '--space', 'Main', '--name', 'Progress', '--text', 'x'],
    '--title',
    ['opencove node create note --space Main --title Progress --text x'],
  ],
  [
    ['agent', 'prompt', '--node', 'Reviewer', '--message', 'Check it'],
    '--text',
    ["opencove agent prompt --node Reviewer --text 'Check it'"],
  ],
  [['node', 'get', '--id', 'node-123'], '--node', ['opencove node get --node node-123']],
  [['project', 'add', '--dir', '/tmp/x'], '--path', ['opencove project add --path /tmp/x']],
  [['node', 'get', '--nod', 'node-123'], '--node', ['opencove node get --node node-123']],
])('names the declared option for %j', async (argv, option, next) => {
  // The caller is inside OpenCove, where each corrected line is complete.
  const f = fixture({
    ...inside,
    OPENCOVE_NODE_ID: 'node-123456',
    OPENCOVE_SPACE_ID: 'space-123456',
    OPENCOVE_PROJECT_ID: 'project-123456',
  })
  expect(await run(argv, f.io)).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  const error = f.error()
  expect(error.message).toContain(`use ${option}`)
  expect(error.next).toEqual(next)
})

it.each([
  [['node', 'delete', '--node', 'a', '--force'], 'opencove node delete --node a'],
  [['node', 'delete', '--node', 'a', '--yes'], 'opencove node delete --node a'],
  [['node', 'delete', '-y', '--node', 'a'], 'opencove node delete --node a'],
])('says there is no confirmation prompt for %j', async (argv, next) => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(2)
  const error = f.error()
  expect(error.message).toContain('there is no confirmation prompt')
  expect(error.hint).toContain('--dry-run')
  expect(error.next).toEqual([next])
})

it('keeps --force where a command declares it', async () => {
  const parsed = await parseInside(['worktree', 'archive', '--space', 'Review', '--force'])
  expect(parsed.options.force).toBe(true)
})
