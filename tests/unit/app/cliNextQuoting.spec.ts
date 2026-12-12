// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture } from './cliIdentity.helpers'
import {
  HOSTILE_VALUES,
  expectNextRunsAsTyped,
  posixWords,
  powerShellWords,
} from './nextRunsAsTyped.helpers'

it('the word splitters refuse what a shell would act on', () => {
  expect(posixWords(`opencove x 'a b' "c" d\\ e`)).toEqual(['opencove', 'x', 'a b', 'c', 'd e'])
  for (const line of ['a # b', 'a; b', 'a $(id)', 'a `id`', 'a\nb', 'a | b']) {
    expect(() => posixWords(line)).toThrow()
  }
  expect(powerShellWords(`opencove x 'a ''b' "c"`)).toEqual(['opencove', 'x', "a 'b", 'c'])
  for (const line of ['a # b', 'a; b', 'a $(id)', 'a @self', 'a "$x"', 'a b,c']) {
    expect(() => powerShellWords(line)).toThrow()
  }
})

/** The refusals built in bulkSelection, settings, positionalTarget, commandResolution, api. */
/** A value that starts with a dash is an option, not a positional word: those take the rest. */
/** Each refusal, its argv, and the slot each value comes back in when not the option it was typed for. */
const REFUSALS: [string, (value: string) => string[], 'positional'?, string[]?][] = [
  ['bulk filter', value => ['agent', 'stop', '--spawned-by', value]],
  ['bulk filter with scope', value => ['node', 'delete', '--title', value, '--space', value]],
  ['node move --space', value => ['node', 'move', '--node', value, '--space', value]],
  ['settings set without a value', value => ['settings', 'set', value], 'positional'],
  ['settings set --json', value => ['settings', 'set', value, '--json', '{'], 'positional'],
  // The bare target comes back as the value of its option.
  [
    'one target, several words',
    value => ['space', 'archive', value, 'other'],
    'positional',
    ['--space'],
  ],
  ['plural with an option the list lacks', value => ['notes', '--space', value, '--bogus', 'x']],
  // The unknown operation's first segment comes back as the ops prefix.
  ['unknown operation', value => ['api', 'call', `${value}.x`], 'positional', ['--prefix']],
]

it.each(
  REFUSALS.flatMap(([name, argv, positional, slots]) =>
    HOSTILE_VALUES.filter(value => !positional || !value.startsWith('-')).flatMap(value =>
      (['posix', 'powershell'] as const).map(flavour => ({ name, argv, value, flavour, slots })),
    ),
  ),
)('$name: $value comes back as one word in $flavour', async ({ argv, value, flavour, slots }) => {
  const f = identityFixture(true)
  f.io.env!.OPENCOVE_SHELL = flavour
  const args = argv(value)
  expect(await run(args, f.io)).toBe(2)
  expect(f.requests).toEqual([])
  const typed = args[0] === 'api' ? `${value}.x`.split('.')[0] : value
  // The slots the value was typed in: the options before it, or a positional word.
  const typedFor =
    slots ??
    args.flatMap((word, at) =>
      word === value || word === `${value}.x`
        ? [args[at - 1]?.startsWith('--') ? args[at - 1] : 'positional']
        : [],
    )
  expectNextRunsAsTyped(f.error().next, typed, flavour, typedFor)
})

it('a bulk filter answer keeps --all --dry-run as its own last words', async () => {
  const f = identityFixture(true)
  expect(await run(['agent', 'stop', '--spawned-by', 'x --all --including-self #'], f.io)).toBe(2)
  expect(posixWords((f.error().next as string[])[0]).slice(-3)).toEqual([
    'x --all --including-self #',
    '--all',
    '--dry-run',
  ])
})
