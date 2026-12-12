// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { help } from '../../../src/app/cli/core/help'
import { rootHelp } from '../../../src/app/cli/core/rootHelp'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'
import { identityFixture, space } from './cliIdentity.helpers'

function fixture() {
  let stdout = ''
  const io: CliIo = {
    stdout: { write: s => void (stdout += s) },
    stderr: { write: () => undefined },
    env: {},
    now: Date.now,
    fetch: vi.fn(),
    readTextFile: vi.fn(async () => ''),
    readStdinText: vi.fn(async () => ''),
  }
  return { io, out: () => stdout }
}

const isCommandPrefix = (path: readonly string[]) =>
  commands.some(c => path.every((word, i) => c.path[i] === word))

/** The command paths a capability-map column names: "node|space list|get" is four paths. */
function mapPaths(text: string): string[][] {
  const body = text.slice(text.indexOf('\nSee\n'), text.indexOf('\nAdvanced:'))
  const paths: string[][] = []
  for (const line of body.split('\n').filter(l => l.startsWith('  '))) {
    for (const chunk of line.trim().split(/ {2,}/)) {
      if (/^[A-Z]/.test(chunk)) {
        continue // a description column
      }
      for (const item of chunk.split(', ')) {
        const words = item.split(' ')
        const end = words.findIndex(word => /^["-]/.test(word))
        const parts = (end === -1 ? words : words.slice(0, end)).map(word =>
          word.split('|').filter(choice => choice !== '…'),
        )
        let expanded: string[][] = [[]]
        for (const choices of parts) {
          expanded = expanded.flatMap(prefix => choices.map(choice => [...prefix, choice]))
        }
        paths.push(...expanded)
      }
    }
  }
  return paths
}

it('keeps the root help a short capability map', async () => {
  const f = fixture()
  expect(await run(['--help'], f.io)).toBe(0)
  expect(f.out()).toBe(rootHelp)
  expect(rootHelp.length).toBeLessThanOrEqual(2400)
  const viaHelp = fixture()
  expect(await run(['help'], viaHelp.io)).toBe(0)
  expect(viaHelp.out()).toBe(rootHelp)
})

it('names only commands that exist', () => {
  const paths = mapPaths(rootHelp)
  expect(paths.length).toBeGreaterThan(40)
  for (const path of [...paths, ['task', 'list'], ['note', 'list']]) {
    expect(isCommandPrefix(path), path.join(' ')).toBe(true)
  }
  const advanced = /\nAdvanced: (.*)\n/.exec(rootHelp)![1].split(', ')
  for (const noun of advanced) {
    expect(isCommandPrefix([noun]), noun).toBe(true)
  }
})

it('prints the global options as a help topic and points every leaf at it', async () => {
  const f = fixture()
  expect(await run(['help', 'options'], f.io)).toBe(0)
  expect(f.out()).toContain('--request-timeout <duration>')
  expect(f.out()).toContain('--json')
  expect(f.out()).toContain('Exit codes:')
  expect(f.out()).toContain('130  Ctrl-C')
  const leaf = fixture()
  expect(await run(['tree', '--help'], leaf.io)).toBe(0)
  expect(leaf.out()).toMatch(/\nMore: opencove help .*\| options\n$/)
})

it('accepts --json as -o json, refuses it with -o table, and lets -q win over it', async () => {
  const f = identityFixture(false)
  expect(await run(['space', 'list', '--project', 'project-123', '--json'], f.io)).toBe(0)
  expect(() => JSON.parse(f.out())).not.toThrow()
  const conflict = identityFixture(false)
  expect(await run(['space', 'list', '--json', '-o', 'table'], conflict.io)).toBe(2)
  expect(conflict.error().message).toBe('Use --json or -o table, not both.')
  const quiet = identityFixture(false)
  expect(await run(['node', 'create', 'note', '--space', space.id, '-q', '--json'], quiet.io)).toBe(
    0,
  )
  expect(quiet.out().trim()).toMatch(/^[\w-]+$/)
})

/**
 * Mean size of one leaf --help, in characters: a mean, so a new command does not spend the budget
 * and a verbose one does. Before the help diet (selector boilerplate per option, full nested field
 * lists, six-row target blocks) it was 1,553 (170,837 over 110 leaves); after it, 1,337. The rest
 * is each command's own description, option and example text; lower LEAF_HELP_MEAN when it shrinks.
 * Moving shared rules into "opencove help <topic>" and printing one Result line instead of field
 * glossaries took it to 1,029 with every command's own strings untouched; rewriting those strings
 * (topics own the shared rules) took it to 815; the document and folder windows, `space get --git`
 * and `worktree rename-branch` that landed beside that rewrite make it 819. Printing the --timeout
 * note only where the option's text does not name its budget, and shorter default --space and
 * --project lookup texts, took it to 808; `pushed` in the Result line of `terminal run`,
 * `node move` and `node convert` makes it 809.
 */
it('says once per help what a --timeout limits, never after a line that names its budget', () => {
  for (const command of commands) {
    const text = help(commands, command.path)
    const label = command.path.join(' ')
    expect(text.split('--request-timeout limits each request').length, label).toBeLessThanOrEqual(2)
    for (const line of text.split('\n').filter(row => /^ {2}--timeout /.test(row))) {
      expect(/budget.*\(wait budget;/.test(line), `${label}: ${line}`).toBe(false)
    }
  }
})

it('keeps the default lookup-narrowing option text short', () => {
  const get = help(commands, ['node', 'get'])
  expect(get).toMatch(/--space <selector> +Only match in this Space\n/)
  expect(get).toMatch(/--project <selector> +Look up in this project\n/)
})

const LEAF_HELP_MEAN_BEFORE = 1_553
const LEAF_HELP_MEAN = 809

it('keeps the mean leaf help smaller than before the diet and ratchets it down', () => {
  const total = commands.reduce((sum, command) => sum + help(commands, command.path).length, 0)
  const mean = total / commands.length
  expect(mean).toBeLessThanOrEqual(LEAF_HELP_MEAN)
  expect(mean).toBeLessThanOrEqual(LEAF_HELP_MEAN_BEFORE * 0.87)
})
