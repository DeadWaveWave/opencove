// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { choiceCorrection } from '../../../src/app/cli/core/choiceCorrections'
import { identityFixture } from './cliIdentity.helpers'
import { expectNextParses } from './cliCorrections.helpers'

const refused = async (argv: string[]) => {
  const f = identityFixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  return f.error()
}

it.each([
  ['in_progress', 'doing'],
  ['In-Progress', 'doing'],
  ['wip', 'doing'],
  ['started', 'doing'],
  ['completed', 'done'],
  ['closed', 'done'],
  ['backlog', 'todo'],
  ['open', 'todo'],
  ['needs_review', 'ai_done'],
  ['AI-DONE', 'ai_done'],
])('a task status %s is corrected to %s in next, never run', async (typed, meant) => {
  const error = await refused(['task', 'update', 'Write docs', '--status', typed])
  expect(error.message).toContain(`"${meant}"`)
  expect(error.next).toEqual([`opencove task update 'Write docs' --status ${meant}`])
})

it('keeps the --option=value form and the other words as written', async () => {
  const error = await refused([
    'node',
    'update',
    '--node',
    'Write docs',
    '--status=WIP',
    '--pretty',
  ])
  expect(error.next).toEqual(["opencove node update --node 'Write docs' --status=doing --pretty"])
})

it('a value that matches nothing keeps the help next', async () => {
  const error = await refused(['task', 'update', 'Write docs', '--status', 'zzz'])
  expect(error.next).toEqual(['opencove task update --help'])
})

it('every enum matches ignoring case and separators', () => {
  expect(choiceCorrection('TABLE', ['json', 'table', 'text'])).toBe('table')
  expect(choiceCorrection('ai done', ['todo', 'doing', 'ai_done', 'done'])).toBe('ai_done')
  // A synonym only applies where its target is a choice.
  expect(choiceCorrection('wip', ['json', 'table'])).toBeUndefined()
})

it.each([
  [
    ['task', 'update', 'Fix login', '--status', 'in_progress', '--label', 'red'],
    "opencove task update 'Fix login' --status doing --color red",
    ['use --color', '"in_progress" is "doing"'],
  ],
  [
    ['task', 'update', 'Fix login', '--label', 'red', '--status', 'wip'],
    "opencove task update 'Fix login' --color red --status doing",
    ['use --color', '"wip" is "doing"'],
  ],
  [
    ['task', 'update', 'Fix login', '--colour', 'red', '--fields', 'id,titl'],
    "opencove task update 'Fix login' --color red --fields id,title",
    ['use --color', '"titl" is "title"'],
  ],
])('folds every known correction of %j into one next', async (argv, next, notes) => {
  const error = await refused(argv)
  if (next) {
    expect(error.next).toEqual([next])
  }
  for (const note of notes) {
    expect(error.message.split(note).length - 1, note).toBe(1)
  }
  await expectNextParses(error.next)
})

it('two wrong choices are both corrected', async () => {
  const error = await refused([
    'task',
    'update',
    'Fix login',
    '--status',
    'wip',
    '--priority',
    'HIGH',
  ])
  expect(error.next).toEqual(["opencove task update 'Fix login' --status doing --priority high"])
  expect(error.message).toContain('"HIGH" is "high"; "wip" is "doing"')
  await expectNextParses(error.next)
})

it('a wrong -o value is not corrected into a command without its words', async () => {
  const error = await refused(['task', 'list', '-o', 'TABLE'])
  expect(error.next).toEqual(['opencove task list --help'])
})

it('a folded command that still has an uncorrectable mistake answers with its own refusal', async () => {
  const error = await refused([
    'task',
    'update',
    'Fix login',
    '--label',
    'red',
    '--stauts',
    'doing',
    '--bogus',
    'x',
  ])
  expect(error.message).toMatch(/^Unknown option --bogus/)
  expect(error.hint).toContain('use --color; use --status')
  // Never the folded command with --bogus in it: every next parses.
  expect(error.next?.join('\n')).not.toContain('--bogus')
  await expectNextParses(error.next)
})

it('a correction round reads no stdin: stdin is read at most once, never while correcting', async () => {
  const f = identityFixture()
  expect(
    await run(['note', 'update', 'Progress', '--colour', 'red', '--text-file', '-'], f.io),
  ).toBe(2)
  expect(f.io.readStdinText).not.toHaveBeenCalled()
  expect(f.error().next).toEqual(['opencove note update Progress --color red --text-file -'])
})

it('corrects the occurrence of a repeated option that holds the wrong value', async () => {
  const error = await refused(['search', 'login', '--kind', 'note', '--kind', 'NOTE'])
  expect(error.next).toEqual(['opencove search login --kind note --kind note'])
  const inline = await refused(['search', 'login', '--kind=note', '--kind=TASK'])
  expect(inline.next).toEqual(['opencove search login --kind=note --kind=task'])
})

it('the same mistake twice in a line is corrected twice, in one next that parses', async () => {
  const twice = await refused(['search', 'login', '--kind', 'NOTE', '--kind', 'NOTE'])
  expect(twice.next).toEqual(['opencove search login --kind note --kind note'])
  expect(twice.hint).toBe('The next command is yours with these corrections.')
  await expectNextParses(twice.next)
  // A third, different mistake after the repeated one is folded in too: no command that would
  // be refused again is printed.
  const three = await refused([
    'search',
    'x',
    '--kind',
    'NOTE',
    '--kind',
    'NOTE',
    '--kind',
    'Space',
  ])
  expect(three.next).toEqual(['opencove search x --kind note --kind note --kind space'])
  expect(three.message).toContain('"NOTE" is "note"; "Space" is "space"')
  expect(three.hint).toBe('The next command is yours with these corrections.')
  await expectNextParses(three.next)
})

it('more mistakes than the folding checks get no command that was not checked', async () => {
  const kinds = ['NOTE', 'TASK', 'WEBSITE', 'AGENT', 'TERMINAL', 'PLUGIN', 'DOCUMENT', 'FOLDER']
  const line = (values: string[]) => ['search', 'x', ...values.flatMap(kind => ['--kind', kind])]
  // Eight are folded into one next that parses.
  const eight = await refused(line(kinds))
  expect(eight.next).toEqual([
    `opencove search x ${kinds.map(kind => `--kind ${kind.toLowerCase()}`).join(' ')}`,
  ])
  await expectNextParses(eight.next)
  // A ninth is answered as what still stops the command, with help: its own corrected line was
  // never parsed, so it is not printed.
  const nine = await refused(line([...kinds, 'IMAGE']))
  expect(nine.message).toContain('"IMAGE"')
  expect(nine.hint).toContain('After the corrections already made (')
  expect(nine.next).toEqual(['opencove search --help'])
})

it('a correction round does not judge a file it did not read', async () => {
  // --input-file holds JSON: the round that checks the corrected words has no file content, so
  // it must not answer "Invalid JSON" for a file that is valid.
  const f = identityFixture()
  expect(await run(['api', 'call', 'node.list', '--inpt-file', 'input.json'], f.io)).toBe(2)
  expect(f.io.readTextFile).not.toHaveBeenCalled()
  expect(f.error()).toMatchObject({
    message: 'Unknown option --inpt-file for "opencove api call": use --input-file.',
    next: ['opencove api call node.list --input-file input.json'],
  })
})

it('answers --text on fs write with --content, the name note and task use for it', async () => {
  const error = await refused(['fs', 'write', 'notes.txt', '--text', 'hi'])
  expect(error.message).toBe('Unknown option --text for "opencove fs write": use --content.')
  expect(error.next).toEqual(['opencove fs write notes.txt --content hi'])
  await expectNextParses(error.next)
})
