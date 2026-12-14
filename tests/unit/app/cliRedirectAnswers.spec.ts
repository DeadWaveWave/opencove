// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'

/** Answers to commands that do not exist: refused before connecting, with their next commands. */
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

async function refused(argv: string[]) {
  // The caller is inside OpenCove, where the corrected line is complete.
  const f = fixture({
    OPENCOVE_ENV: '1',
    OPENCOVE_NODE_ID: 'node-123456',
    OPENCOVE_SPACE_ID: 'space-123456',
    OPENCOVE_PROJECT_ID: 'project-123456',
  })
  expect(await run(argv, f.io), argv.join(' ')).toBe(2)
  expect(f.io.fetch).not.toHaveBeenCalled()
  return f.error()
}

it('an answer keeps only the connection options: -o, --fields, --limit and --timeout would fail there', async () => {
  const f = fixture()
  const argv = [
    'node',
    'restore',
    '--node',
    'Ideas',
    '-o',
    'text',
    '--fields',
    'title',
    '--limit',
    '3',
  ]
  expect(await run(['--user-data', '/tmp/profile-b', '--timeout', '900', ...argv], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove activity list --user-data /tmp/profile-b'])
  const g = fixture()
  const connection = [
    '--endpoint',
    'http://127.0.0.1:9',
    '--token',
    't',
    '--request-timeout',
    '30s',
  ]
  expect(await run([...connection, 'undo'], g.io)).toBe(2)
  // The token is never printed (callerWords): a next is logged and pasted.
  expect(g.error().next).toEqual([
    'opencove activity list --endpoint http://127.0.0.1:9 --request-timeout 30s',
  ])
})

it.each([
  [['space', 'arrange', 'Review'], 'Review'],
  [['space', 'tidy', 'Review'], 'Review'],
  [['space', 'layout', '--space', 'Review'], 'Review'],
  [['space', 'organize', 'Review'], 'Review'],
  [['node', 'arrange', 'Review'], 'Review'],
  [['tidy', 'Review'], 'Review'],
  [['arrange', 'Review'], 'Review'],
  [['canvas', 'tidy', 'Review'], 'Review'],
  [['canvas', 'layout'], undefined],
  [['canvas', 'organize'], undefined],
  [['space', 'tidy'], undefined],
])('%j answers with canvas arrange in next and never runs it (a write)', async (argv, space) => {
  const answer = await refused(argv)
  const target = space ? ` --space ${space}` : ''
  expect(answer.next).toEqual([
    `opencove canvas arrange${target} --dry-run`,
    `opencove canvas arrange${target}`,
  ])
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
