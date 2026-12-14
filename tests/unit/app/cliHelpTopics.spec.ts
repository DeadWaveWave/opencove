// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { help } from '../../../src/app/cli/core/help'
import { groupExamples } from '../../../src/app/cli/core/helpCatalog'
import { EXIT_CODES, helpTopics, topicHelp } from '../../../src/app/cli/core/helpTopics'
import { rootHelp } from '../../../src/app/cli/core/rootHelp'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'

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
  return { io, out: () => stdout, fetch: io.fetch }
}

/** The longest command path an example line starts with, and its option names. */
function resolves(example: string) {
  const words = example.replace(/^opencove /, '').split(' ')
  const command = commands
    .filter(c => c.path.every((word, i) => words[i] === word))
    .sort((a, b) => b.path.length - a.path.length)[0]
  expect(command, example).toBeDefined()
  for (const flag of words.filter(word => /^--[a-z]/.test(word))) {
    const name = flag.slice(2).replace(/^no-/, '')
    expect(
      Object.hasOwn(command.options ?? {}, name) ||
        ['fields', 'limit', 'json', 'output', 'pretty'].includes(name),
      `${example}: ${flag}`,
    ).toBe(true)
  }
}

it.each(Object.keys(helpTopics))(
  'prints the %s topic, short and with runnable examples',
  async name => {
    const f = fixture()
    expect(await run(['help', name], f.io)).toBe(0)
    expect(f.out()).toBe(topicHelp(name, commands))
    expect(f.out().length).toBeLessThanOrEqual(2500)
    for (const line of f
      .out()
      .split('\n')
      .filter(l => l.startsWith('  opencove '))) {
      resolves(line.trim())
    }
    expect(f.fetch).not.toHaveBeenCalled()
  },
)

it('lists every topic in the root help and keeps the skill guides reachable', async () => {
  for (const name of Object.keys(helpTopics)) {
    expect(rootHelp).toContain(`${name} (${helpTopics[name].purpose})`)
  }
  const guide = fixture()
  expect(await run(['help', 'wait'], guide.io)).toBe(0)
  expect(guide.out()).toContain('# Wait for an exact turn or a node state')
})

it('prints one exit-code table everywhere', async () => {
  const exitLine = /\nExit +(.*)\n/.exec(rootHelp)![1]
  expect(exitLine.split(' · ').map(item => Number(item.split(' ')[0]))).toEqual(
    EXIT_CODES.map(e => e.code),
  )
  for (const name of ['options', 'errors']) {
    const text = topicHelp(name, commands)!
    for (const { code, meaning } of EXIT_CODES) {
      expect(text).toMatch(new RegExp(`\\n  ${code} +${meaning}\\n`))
    }
  }
})

it('puts examples right after the summary and points at the topics that apply', () => {
  const text = help(commands, ['node', 'create', 'note'])
  const [usage, summary, blank, examples] = text.split('\n')
  expect([usage.startsWith('Usage: '), summary, blank, examples]).toEqual([
    true,
    'Create a note node',
    '',
    'Examples:',
  ])
  expect(text).toContain(
    '\nMore: opencove help selectors | placement | output | errors | options\n',
  )
  expect(text).not.toContain('Selectors: @self')
  expect(text).toContain('--text <text>, --text-file <path|->')
})

it('gives group help runnable examples and labels nested groups by intent', () => {
  for (const [group, lines] of Object.entries(groupExamples)) {
    expect(help(commands, group.split(' '))).toContain(lines[0])
    lines.forEach(resolves)
  }
  expect(help(commands, ['plugin'])).not.toContain('canvas targets')
  expect(help(commands, ['agent'])).not.toContain('canvas targets')
  const create = help(commands, ['node', 'create'])
  expect(create).toContain('Shared options:')
  for (const kind of ['note', 'task', 'website', 'agent', 'terminal']) {
    expect(create).toContain(`  opencove node create ${kind} `)
  }
})

it('help selectors says --root-canvas means the nodes in no Space (the tree label)', async () => {
  expect(topicHelp('selectors', commands)).toMatch(/--root-canvas \(nodes in no\s+Space\)/)
})
