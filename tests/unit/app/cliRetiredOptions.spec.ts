// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { help } from '../../../src/app/cli/core/help'
import type { CliIo } from '../../../src/app/cli/core/io'
import { run } from '../../../src/app/cli/core/run'

// A retired option is still accepted, so that a script that was right when it was written keeps
// working. Nothing teaches it any more, and a run that gives it says so on stderr.

const NOTICE =
  '--contract has no use any more: every operation has a schema. It will be removed in a later version.\n'

async function ops(...args: string[]) {
  let stdout = ''
  let stderr = ''
  const exit = await run(['api', 'ops', ...args], {
    stdout: { write: text => void (stdout += text) },
    stderr: { write: text => void (stderr += text) },
    env: {},
    fetch: vi.fn(),
    now: Date.now,
    readTextFile: vi.fn(),
    readStdinText: vi.fn(),
  } as CliIo)
  return { exit, stdout, stderr }
}

it('takes --contract, answers as before and writes one line to stderr', async () => {
  const all = await ops()
  const schema = await ops('--contract', 'schema')
  const legacy = await ops('--contract=legacy')

  expect(all).toMatchObject({ exit: 0, stderr: '' })
  expect(schema).toEqual({ exit: 0, stdout: all.stdout, stderr: NOTICE })
  expect(legacy).toEqual({ exit: 0, stdout: '[]\n', stderr: NOTICE })
})

it('does not name it in help or as a correction', async () => {
  const page = await ops('--contract', 'schema', '--help')
  const misspelled = await ops('--contracts', 'schema')

  expect(page.stdout).toContain('--domains')
  expect(page.stdout).not.toContain('--contract')
  expect(page.stderr).toBe('')
  expect(misspelled.exit).toBe(2)
  expect(misspelled.stderr).toContain('Unknown option --contracts')
  expect(misspelled.stderr).not.toMatch(/--contract\b/)
})

it('is in no example or option list of any command', () => {
  const retired = commands.flatMap(command =>
    Object.entries(command.options ?? {}).flatMap(([name, spec]) =>
      spec.retired ? [{ command, name }] : [],
    ),
  )

  expect(retired.map(({ command, name }) => `${command.path.join(' ')} --${name}`)).toEqual([
    'api ops --contract',
  ])
  for (const { command, name } of retired) {
    const pages = [help(commands, command.path), help(commands, command.path.slice(0, -1))]
    expect(pages.join('\n')).not.toContain(`--${name}`)
  }
})
