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

const commandName = (path: readonly string[]) => path.join(' ')

/** Option names whose declarations disagree today, by the property that disagrees. */
const meaningExceptions: Record<string, { property: 'selector' | 'type'; reason: string }> = {
  task: {
    property: 'selector',
    reason:
      'node create agent --task takes a task node ID without selector resolution; task claim/release resolve --task as a node selector.',
  },
  near: {
    property: 'selector',
    reason:
      'space move --near accepts a Space or a node and resolves it in execute (Space first, @self/@parent as nodes); a single selector kind cannot express that, while every node placement --near is a node selector.',
  },
  pinned: {
    property: 'type',
    reason:
      'node create website declares a boolean, node update website a true|false string; the parser accepts --pinned, --no-pinned and --pinned true|false for both, so update can become a boolean.',
  },
}

/** Long-form text options; short labels (title, name, query, search) need no file variant. */
const freeTextOptions = ['text', 'prompt', 'requirement', 'content', 'input', 'params', 'message']
const freeTextExceptions: Record<string, string> = {
  'node create task --requirement':
    'Requirement text predates file variants; add --requirement-file.',
  'node update task --requirement':
    'Requirement text predates file variants; add --requirement-file.',
}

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
