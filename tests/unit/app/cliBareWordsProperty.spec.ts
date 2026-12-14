// @vitest-environment node
/**
 * The bare-word rule as a property over the real registry: for every command that reads bare
 * words, lines built from a small grammar (target bare or as an option, before or after the
 * other options; 0-4 extra words; with and without `--`; a free-text option given or not; the
 * kind's alias spelling) either parse keeping every word, or are a usage refusal whose every
 * `next` parses and keeps every word (or the message names the word it drops).
 */
import { expect, it, vi } from 'vitest'
import { parseCommand } from '../../../src/app/cli/core/args'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import type { Command } from '../../../src/app/cli/core/command'
import { CliError } from '../../../src/app/cli/core/errors'
import type { CliIo } from '../../../src/app/cli/core/io'
import { primaryTarget, targetAliases } from '../../../src/app/cli/core/positionalTarget'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'

const env = { OPENCOVE_ENV: '1' }
const io = (): CliIo => ({
  stdout: { write: () => undefined },
  stderr: { write: () => undefined },
  env,
  now: Date.now,
  fetch: vi.fn(),
  readTextFile: vi.fn(async () => 'text'),
  readStdinText: vi.fn(async () => 'text'),
})

type Outcome = { values: string[] } | { code: string; message: string; next: string[] }

async function outcome(argv: string[]): Promise<Outcome> {
  const command = resolveCommandPath(commands, argv)
  if (!command) {
    return { code: 'cli.unknown', message: argv.join(' '), next: [] }
  }
  try {
    const parsed = await parseCommand(argv, command, io())
    const values = [...Object.values(parsed.options), ...parsed.positionals]
      .flat()
      .map(String)
      .flatMap(value => value.split(' '))
    return { values }
  } catch (error) {
    if (!(error instanceof CliError)) {
      throw error
    }
    return { code: error.code, message: error.message, next: error.next ?? [] }
  }
}

/** The target option a bare word names, when the command reads one. */
function bareTarget(command: Command): string | undefined {
  const key = primaryTarget(command)
  if (key !== undefined) {
    return key
  }
  const required = Object.entries(command.options ?? {}).filter(
    ([, spec]) => spec.required && spec.selector,
  )
  return command.positionals?.length && required.length === 1 ? required[0][0] : undefined
}

/** Commands the bare-word rule covers: a bare target, or a free-text slot. */
const covered = commands.filter(
  command =>
    bareTarget(command) !== undefined || (command.positionals ?? []).some(slot => slot.freeText),
)

/** A free-text option the caller may give: one with a file variant, else a name/title. */
function textOption(command: Command): string | undefined {
  const entries = Object.entries(command.options ?? {}).filter(
    ([, spec]) =>
      spec.type === 'string' && !spec.multiple && !spec.selector && !spec.choices && !spec.required,
  )
  return (
    entries.find(([, spec]) => spec.fileVariant)?.[0] ??
    entries.find(([key]) => ['title', 'name'].includes(key))?.[0]
  )
}

function* lines(command: Command): Generator<{ argv: string[]; words: string[] }> {
  const target = bareTarget(command)
  const spellings = target ? [target, ...[...targetAliases(command).keys()]] : []
  const text = textOption(command)
  const slots = (command.positionals ?? []).filter(slot => slot.required).length
  for (const extra of [0, 1, 2, 3, 4]) {
    const free = Array.from({ length: extra + slots }, (_, i) => `w${i + 1}`)
    for (const form of ['none', 'bare', ...spellings.map(s => `--${s}`)]) {
      if (form === 'none' && target && command.options![target].required && !free.length) {
        continue
      }
      for (const placement of ['before', 'after']) {
        for (const withText of text ? [false, true] : [false]) {
          for (const dashes of [false, true]) {
            const words = form === 'bare' ? ['Target', ...free] : free
            if (dashes && !words.length) {
              continue
            }
            const option = form.startsWith('--') ? [form, 'Target'] : []
            const value = withText ? [`--${text}`, 'Value'] : []
            const options = [...option, ...value]
            const body = dashes
              ? [...options, '--', ...words]
              : placement === 'before'
                ? [...options, ...words]
                : [...words, ...options]
            yield { argv: [...command.path, ...body], words }
          }
        }
      }
    }
  }
}

it('keeps every bare word, whatever the order, in the result or in every next', async () => {
  const failures: string[] = []
  let checked = 0
  for (const command of covered) {
    for (const { argv, words } of lines(command)) {
      checked += 1
      const result = await outcome(argv)
      const line = argv.join(' ')
      if ('values' in result) {
        const lost = words.filter(word => !result.values.includes(word))
        if (lost.length) {
          failures.push(`${line}: ran without ${lost.join(', ')}`)
        }
        continue
      }
      // Fewer words than the command needs: the missing value cannot be written for the caller.
      if (result.code !== 'cli.usage' || result.message.startsWith('Missing required option')) {
        continue
      }
      for (const next of result.next) {
        if (next.includes(' -- --')) {
          failures.push(`${line}: next has an option after --: ${next}`)
        }
        const decoded = decodeShellWords(next)
        if (!decoded) {
          failures.push(`${line}: next does not decode: ${next}`)
          continue
        }
        const parsed = await outcome(decoded.slice(1))
        if ('code' in parsed && parsed.code === 'cli.usage') {
          failures.push(`${line}: next ${next} is refused: ${parsed.message}`)
          continue
        }
        const kept = 'values' in parsed ? parsed.values : decoded
        // A word the next leaves out is named in the message (an extra word, another target).
        const lost = words.filter(
          word => !kept.includes(word) && !new RegExp(`\\b${word}\\b`).test(result.message),
        )
        if (lost.length) {
          failures.push(`${line}: next ${next} drops ${lost.join(', ')}`)
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(1000)
  expect(failures.slice(0, 40)).toEqual([])
})
