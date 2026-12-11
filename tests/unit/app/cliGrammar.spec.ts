// @vitest-environment node
/**
 * The CLI grammar ratchet: one meaning per option name, a file variant for every free-text
 * option, a summary and an example for every command, one command per path. Each allowlist
 * names today's exceptions with the reason; an entry that is no longer needed fails, so the
 * lists only shrink.
 */
import { expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { commandExamples } from '../../../src/app/cli/core/helpCatalog'
import { help } from '../../../src/app/cli/core/help'

const commandName = (path: readonly string[]) => path.join(' ')

/** Option names whose declarations disagree today, by the property that disagrees. */
const meaningExceptions: Record<string, { property: 'selector' | 'type'; reason: string }> = {
  near: {
    property: 'selector',
    reason:
      'space move --near accepts a Space or a node and resolves it in execute (Space first, @self/@parent as nodes); a single selector kind cannot express that, while every node placement --near is a node selector.',
  },
}

/** Long-form text options; short labels (title, name, query, search) need no file variant. */
const freeTextOptions = ['text', 'prompt', 'requirement', 'content', 'input', 'params', 'message']
const freeTextExceptions: Record<string, string> = {}

const exampleExceptions: Record<string, string> = {}

it('gives each option name one selector kind and one value type', () => {
  const found: Record<string, { property: 'selector' | 'type'; values: string[] }> = {}
  for (const property of ['selector', 'type'] as const) {
    const declared = new Map<string, Set<string>>()
    for (const command of commands) {
      for (const [name, spec] of Object.entries(command.options ?? {})) {
        const value = property === 'selector' ? (spec.selector ?? 'none') : spec.type
        declared.set(name, (declared.get(name) ?? new Set()).add(value))
      }
    }
    for (const [name, values] of declared) {
      if (values.size > 1) {
        found[name] = { property, values: [...values].sort() }
      }
    }
  }
  expect(
    Object.fromEntries(Object.entries(found).map(([name, { property }]) => [name, property])),
  ).toEqual(
    Object.fromEntries(
      Object.entries(meaningExceptions).map(([name, { property }]) => [name, property]),
    ),
  )
})

it('offers a file variant for every free-text option', () => {
  const gaps = commands.flatMap(command =>
    Object.entries(command.options ?? {})
      .filter(([name, spec]) => freeTextOptions.includes(name) && !spec.fileVariant)
      .map(([name]) => `${commandName(command.path)} --${name}`),
  )
  expect(gaps.sort()).toEqual(Object.keys(freeTextExceptions).sort())
})

it('gives every command a summary and an example', () => {
  const missing = commands
    .filter(
      command =>
        !command.summary.trim() ||
        !(command.examples ?? commandExamples[commandName(command.path)])?.length,
    )
    .map(command => commandName(command.path))
  expect(missing.sort()).toEqual(Object.keys(exampleExceptions).sort())
})

it('declares each command path once', () => {
  const seen = new Set<string>()
  const duplicates = commands
    .map(command => commandName(command.path))
    .filter(name => seen.has(name) || !seen.add(name))
  expect(duplicates).toEqual([])
})

/** Destructive mutations without --dry-run today. */
const dryRunExceptions: Record<string, string> = {
  'endpoint remove':
    'Removes one registration the user added; human-only configuration with no scope to preview.',
  'mount remove': 'Removes one mount record; its scope is the mount itself.',
  'worktree archive':
    'Predates the --dry-run rule; should report the worktree and branch it would delete.',
}

it('gives every destructive mutation (delete, remove, archive) a --dry-run', () => {
  const missing = commands
    .filter(command => ['delete', 'remove', 'archive'].includes(command.path.at(-1)!))
    .filter(command => !command.options?.['dry-run'])
    .map(command => commandName(command.path))
  expect(missing.sort()).toEqual(Object.keys(dryRunExceptions).sort())
})

/** Operations added after protocol baseline eeba8a4 (wave 1); an older Worker lacks them. */
const newOperations = [
  'activity.list',
  'canvas.arrange',
  'node.convert',
  'node.move',
  'project.remove',
  'project.rename',
  'settings.get',
  'settings.list',
  'settings.reset',
  'settings.set',
  'space.archive',
  'space.move',
  'terminal.send',
]

it('checks the Worker catalog before any operation newer than the protocol baseline', () => {
  const missing = commands
    .filter(command =>
      [command.operation, ...(command.operationAliases ?? [])].some(
        id => id !== undefined && newOperations.includes(id),
      ),
    )
    .filter(command => !command.requireOperationDiscovery)
    .map(command => commandName(command.path))
  expect(missing).toEqual([])
})

/** Leaf help above 2,000 characters today, by command. */
const longHelpExceptions: Record<string, string> = {
  'agent prompt':
    'Documents delivery guarantees and non-guarantees (pinned by cliAgentPrompt.spec.ts).',
  'agent read': 'Documents reply, screen and turn modes.',
  'agent wait': 'Documents wait conditions, evidence and exit codes.',
  events: 'Documents the event stream, cursors and resume.',
  'node create agent': 'Provider prompt rules and batch launch; owned by the node workstream.',
  'node create note': 'Shared placement paragraphs; owned by the node workstream.',
  'node create task': 'Shared placement paragraphs; owned by the node workstream.',
  'node create terminal': 'Shared placement paragraphs; owned by the node workstream.',
  'node create website': 'Shared placement paragraphs; owned by the node workstream.',
  'node list': 'Per-kind summaries and filters; owned by the node workstream.',
  'node update': 'Kind-agnostic options for every kind; owned by the node workstream.',
  'space create': 'Top-level and child Space modes.',
  'space move': 'Membership and layout rules.',
  'terminal run': 'Placement, wait and exit-code rules.',
}

it('keeps every leaf help under 2,000 characters', () => {
  const long = commands
    .filter(command => help(commands, command.path).length > 2000)
    .map(command => commandName(command.path))
  expect(long.sort()).toEqual(Object.keys(longHelpExceptions).sort())
})

/** Creating leaves that print no single new ID with -q. */
const quietExceptions: Record<string, string> = {
  'plugin run': 'Runs a plugin command; it creates no resource of its own.',
}

it('lets every create, run and add command print only the new ID with -q', () => {
  const missing = commands
    .filter(command => command.path.some(word => ['create', 'run', 'add'].includes(word)))
    .filter(command => !command.quietIdPath)
    .map(command => commandName(command.path))
  expect(missing.sort()).toEqual(Object.keys(quietExceptions).sort())
})
