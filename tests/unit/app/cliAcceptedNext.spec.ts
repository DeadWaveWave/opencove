import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { CliError } from '../../../src/app/cli/core/errors'
import { withAcceptedNext, type LineRefusal } from '../../../src/app/cli/core/acceptedNext'
import { renderNextIn } from '../../../src/app/cli/core/shellFlavour'
import { identityFixture } from './cliIdentity.helpers'

/** The caller's own Worker, file and stdin are never used to check a line. */
function expectNothingOutside(f: ReturnType<typeof identityFixture>) {
  expect(f.fetch).not.toHaveBeenCalled()
  expect(f.io.readStdinText).not.toHaveBeenCalled()
  expect(f.io.readTextFile).not.toHaveBeenCalled()
}

it('offers a corrected command where the caller’s environment makes it complete', async () => {
  const f = identityFixture()
  expect(await run(['note', 'add', '--text', 'x'], f.io)).toBe(2)
  expect(f.error().next).toEqual(['opencove node create note --text x'])
  expect(f.error().hint ?? '').not.toContain('would be refused')
  expectNothingOutside(f)
})

it('outside OpenCove a corrected create lacks its Space: next is its help, the hint says what is missing', async () => {
  const f = identityFixture(false)
  expect(await run(['note', 'add', '--text', 'x'], f.io)).toBe(2)
  const error = f.error()
  expect(error.next).toEqual(['opencove node create note --help'])
  expect(error.hint).toBe(
    'The command for that, opencove node create note --text x, would be refused as written: Missing required option --space (or another target space option) for "opencove node create note".',
  )
  expectNothingOutside(f)
})

it('a corrected option on a line that lacks its target is not offered as it stands', async () => {
  const f = identityFixture()
  expect(await run(['node', 'update', '--colour', 'red'], f.io)).toBe(2)
  const error = f.error()
  expect(error.message).toContain('use --color')
  expect(error.next).toEqual(['opencove node update --help'])
  expect(error.hint).toBe(
    'The command for that, opencove node update --color red, would be refused as written: Missing --node. Choose what to update: --node <selector> (repeatable), or --kind <kind> --all.',
  )
  const whole = identityFixture()
  expect(await run(['node', 'update', '--node', 'Progress', '--colour', 'red'], whole.io)).toBe(2)
  expect(whole.error().next).toEqual(['opencove node update --node Progress --color red'])
})

it('a filtered write outside OpenCove is confirmed only once it names its scope', async () => {
  const bare = identityFixture(false)
  expect(await run(['node', 'delete', '--kind', 'terminal'], bare.io)).toBe(2)
  expect(bare.error().message).toContain('add --all to confirm')
  expect(bare.error().next).toEqual(['opencove node delete --help'])
  expect(bare.error().hint).toBe(
    'Preview it first with --dry-run. The command for that, opencove node delete --kind terminal --all --dry-run, would be refused as written: A filtered delete needs a scope: add --space <selector> or --project <selector>.',
  )
  expectNothingOutside(bare)
  const inside = identityFixture()
  expect(await run(['node', 'delete', '--kind', 'terminal'], inside.io)).toBe(2)
  expect(inside.error().next).toEqual(['opencove node delete --kind terminal --all --dry-run'])
})

it('a command that needs a project is offered where the caller has one', async () => {
  const call = ['api', 'call', 'filesystem.readFileText', '--input', '{"uri":"README.md"}']
  const inside = identityFixture()
  expect(await run(call, inside.io)).toBe(2)
  expect(inside.error().next).toEqual(['opencove mount list --fields mountId,rootUri'])
  const outside = identityFixture(false)
  expect(await run(call, outside.io)).toBe(2)
  expect(outside.error().next).toEqual(['opencove mount list --help'])
  expect(outside.error().hint).toContain(
    'The command for that, opencove mount list --fields mountId,rootUri, would be refused as written: Missing required option --project for "opencove mount list".',
  )
  expectNothingOutside(outside)
})

it('writes the refused line for the caller’s shell', async () => {
  const f = identityFixture(false)
  f.io.env.OPENCOVE_SHELL = 'powershell'
  expect(await run(['task', 'add', 'Fix it'], f.io)).toBe(2)
  const line = "opencove node create task --requirement 'Fix it'"
  expect(f.error().hint).toContain(
    `The command for that, ${renderNextIn({ next: [line] }, 'powershell').next[0]}, would be refused`,
  )
  expect(f.error().next).toEqual(['opencove node create task --help'])
})

function answer(next: string[], hint?: string, details?: unknown) {
  return new CliError('cli.usage', 2, 'Refused.', hint, details, undefined, next)
}
const refusing =
  (refusals: Record<string, LineRefusal>) =>
  async (words: readonly string[]): Promise<LineRefusal | undefined> =>
    refusals[words.join(' ')]

it('keeps the lines the CLI takes and leaves the hint alone while one is left', async () => {
  const error = await withAcceptedNext(
    answer(['opencove a', 'opencove b'], 'Run the one you meant.'),
    refusing({ 'opencove a': { message: 'Missing --x.', help: 'opencove a --help' } }),
    line => line,
  )
  expect(error.next).toEqual(['opencove b'])
  expect(error.hint).toBe('Run the one you meant.')
})

it('replaces a hint that only introduces the next command, and keeps any other', async () => {
  const refusals = { 'opencove a': { message: 'Missing --x.', help: 'opencove a --help' } }
  const introduced = await withAcceptedNext(
    answer(['opencove a'], 'The next command is yours with the option corrected.'),
    refusing(refusals),
    line => line,
  )
  expect(introduced.next).toEqual(['opencove a --help'])
  expect(introduced.hint).toBe(
    'The command for that, opencove a, would be refused as written: Missing --x.',
  )
  const kept = await withAcceptedNext(
    answer(['opencove a'], 'Nothing was changed.'),
    refusing(refusals),
    line => line,
  )
  expect(kept.hint).toBe(
    'Nothing was changed. The command for that, opencove a, would be refused as written: Missing --x.',
  )
})

it('with no command to show the help of, nothing is offered', async () => {
  const error = await withAcceptedNext(
    answer(['opencove nope']),
    refusing({ 'opencove nope': { message: '"nope" is not a command.' } }),
    line => line,
  )
  expect(error.next).toBeUndefined()
  expect(error.hint).toContain('would be refused as written: "nope" is not a command.')
})

it('does not judge a line of another program, or one not built from quoted words', async () => {
  const refusalOf = vi.fn(async () => ({ message: 'never asked' }))
  const next = ['git status', 'opencove node get --node <id>', 'cd "$(opencove space path)"']
  const error = await withAcceptedNext(answer(next, 'As it is.'), refusalOf, line => line)
  expect(error.next).toEqual(next)
  expect(error.hint).toBe('As it is.')
  expect(refusalOf).not.toHaveBeenCalled()
})

it('checks the lines a Worker sent in details the same way', async () => {
  const details = { next: ['opencove a', 'opencove b'], reason: 'kept' }
  const error = await withAcceptedNext(
    answer(['opencove b'], undefined, details),
    refusing({ 'opencove a': { message: 'Missing --x.' } }),
    line => line,
  )
  expect(error.details).toEqual({ next: ['opencove b'], reason: 'kept' })
  expect(error.next).toEqual(['opencove b'])
})
