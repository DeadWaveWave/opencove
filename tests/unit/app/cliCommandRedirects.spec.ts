// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { parseCommand } from '../../../src/app/cli/core/args'
import { commandRedirects } from '../../../src/app/cli/core/commandRedirects'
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
      const argv = [...guess, ...[...given].flatMap(([name, value]) => [`--${name}`, value])]
      const f = fixture()
      expect(await run(argv, f.io), argv.join(' ')).toBe(2)
      expect(f.io.fetch).not.toHaveBeenCalled()
      const { message, next } = f.error()
      expect(message).toContain(`"opencove ${guess.join(' ')}" is not a command.`)
      expect(message).toContain('Nothing was changed.')
      expect(next).toHaveLength(redirect.targets.length)
      for (const line of next!) {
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
  expect(positional.error().next).toContain(
    "opencove node update note --node Example --title 'New name'",
  )
  const missing = fixture()
  expect(await run(['agent', 'kill'], missing.io)).toBe(2)
  expect(missing.error()).toEqual({
    code: 'cli.usage',
    retryable: false,
    message:
      '"opencove agent kill" is not a command. "opencove agent stop" closes an agent window and ends its process, like Close in the app. Nothing was changed.',
    hint: 'Run "opencove agent stop --help" to see its options.',
    next: ['opencove agent stop --help'],
  })
  const kill = fixture()
  expect(await run(['agent', 'kill', '--node', 'Reviewer'], kill.io)).toBe(2)
  expect(kill.error().next).toEqual(['opencove agent stop --node Reviewer'])
})
