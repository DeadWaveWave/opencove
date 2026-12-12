// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'

/** Answers to commands that do not exist: refused before connecting, with their next commands. */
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
  return { io, error: () => JSON.parse(stderr).error as { message: string; next?: string[] } }
}

async function refused(argv: string[]) {
  const f = fixture()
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
