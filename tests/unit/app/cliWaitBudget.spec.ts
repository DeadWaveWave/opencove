// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { durationMs, durationText, waitBudgetGiven } from '../../../src/app/cli/core/waitBudget'
import { identityFixture } from './cliIdentity.helpers'
import { expectNextParses } from './cliCorrections.helpers'

const refused = async (argv: string[]) => {
  const f = identityFixture()
  expect(await run(argv, f.io)).toBe(2)
  expect(f.fetch).not.toHaveBeenCalled()
  return f.error()
}

/** One command line per wait budget: each reads its --timeout as how long to wait. */
const waits: Record<string, string[]> = {
  'agent wait': ['agent', 'wait', '--node', 'Helper'],
  'agent prompt': ['agent', 'prompt', '--node', 'Helper', 'status?', '--wait'],
  'agent delivery': ['agent', 'delivery', 'delivery-1', '--wait'],
  events: ['events'],
  'terminal run': ['terminal', 'run', 'sleep 2; echo done', '--space', 'Main', '--wait'],
  'terminal wait': ['terminal', 'wait', '--node', 'Tests'],
  'terminal send': ['terminal', 'send', '--node', 'Tests', '--text', 'ls', '--until', 'quiet:1s'],
  'terminal restart': ['terminal', 'restart', 'Tests', '--wait'],
  'task run': ['task', 'run', 'Write docs', '--wait'],
  'node create agent': ['node', 'create', 'agent', '--near', '@self', '--prompt', 'x', '--wait'],
}
/** Commands whose --timeout is not a wait budget from 250ms, and why. */
const notWaits: Record<string, string> = {
  // Its own range is 1s to 10m.
  'agent restart': 'restart budget',
}

it('every command with a --timeout of its own is a wait with the 250ms floor, or says why not', () => {
  const own = commands
    .filter(command => command.options?.timeout)
    .map(command => command.path.join(' '))
  expect(own.filter(path => !(path in waits) && !(path in notWaits))).toEqual([])
  for (const path of Object.keys(waits)) {
    expect(own, path).toContain(path)
  }
})

it.each(Object.entries(waits))(
  '%s refuses a bare budget under 250ms before anything is sent, offering seconds',
  async (_path, argv) => {
    const error = await refused([...argv, '--timeout', '90'])
    expect(error.code).toBe('cli.usage')
    expect(error.message).toBe(
      '--timeout 90 is 90 milliseconds, under the 250ms minimum. With a unit: 90s.',
    )
    expect(error.next).toHaveLength(1)
    expect(error.next[0]).toContain('--timeout 90s')
    await expectNextParses(error.next)
  },
)

it('offers the caller’s own command with the number in seconds, quoted to run as written', async () => {
  const error = await refused(['agent', 'wait', '--node', 'Helper', '--timeout', '120'])
  expect(error.message).toBe(
    '--timeout 120 is 120 milliseconds, under the 250ms minimum. With a unit: 120s, 2m.',
  )
  expect(error.next).toEqual(['opencove agent wait --node Helper --timeout 120s'])
  const started = await refused(['terminal', 'run', 'sleep 2; echo done', '--wait', '--timeout=60'])
  expect(started.next).toEqual(["opencove terminal run 'sleep 2; echo done' --wait --timeout=60s"])
})

it('offers no command when the caller wrote a unit, or seconds would still be refused', async () => {
  const unit = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', '100ms'])
  expect(unit.message).toBe('--timeout 100ms is under the 250ms minimum.')
  expect(unit.next).toBeUndefined()
  const zero = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', '0'])
  expect(zero.message).toBe('--timeout 0 is 0 milliseconds, under the 250ms minimum.')
  expect(zero.next).toBeUndefined()
  // 0.1s is 100ms: the number with a unit would be refused as well, so no unit is named.
  const fraction = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', '0.1'])
  expect(fraction.message).toBe('--timeout 0.1 is 0.1 milliseconds, under the 250ms minimum.')
  expect(fraction.next).toBeUndefined()
})

it('folds the unit into the one corrected command when another word was corrected too', async () => {
  const error = await refused([
    'agent',
    'wait',
    '--node',
    'Helper',
    '--until',
    'IDLE',
    '--timeout',
    '120',
  ])
  expect(error.message).toContain('"IDLE" is "idle"; use --timeout 120s')
  expect(error.next).toEqual(['opencove agent wait --node Helper --until idle --timeout 120s'])
  await expectNextParses(error.next)
})

it('keeps the 1ms delivery timeout of agent prompt without --wait', async () => {
  expect(waitBudgetGiven(['agent', 'prompt'], { timeout: 90 })).toBe(false)
  expect(waitBudgetGiven(['agent', 'prompt'], { timeout: 90, wait: true })).toBe(true)
  expect(waitBudgetGiven(['terminal', 'run'], { timeout: 90 })).toBe(false)
})

it.each([
  ['2min', '2m'],
  ['90sec', '90s'],
  ['5 seconds', '5s'],
  ['1hr', '60m'],
  ['2hrs', '120m'],
])('a duration spelled %s is offered as %s', async (typed, meant) => {
  const error = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', typed])
  expect(error.message).toContain(
    'a number with ms, s, m or h, e.g. 30s, 2m or 1h; a bare number is milliseconds',
  )
  expect(error.next).toEqual([`opencove terminal wait --node Tests --timeout ${meant}`])
  await expectNextParses(error.next)
})

it('offers a spelled unit only where the accepted range is known and the value is inside it', async () => {
  // agent restart checks its own 1s to 10m after parsing, so no command is offered for it.
  const restart = await refused(['agent', 'restart', 'Helper', '--timeout', '1hr'])
  expect(restart.message).toContain('--timeout 1hr is not a duration')
  expect(restart.next).toBeUndefined()
  // Without --wait, the --timeout of terminal run is no wait budget.
  const started = await refused(['terminal', 'run', 'ls', '--space', 'Main', '--timeout', '2min'])
  expect(started.message).toContain('--timeout 2min is not a duration')
  expect(started.next).toBeUndefined()
  // 0.1 seconds is 100ms, under the floor of a wait.
  const short = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', '0.1sec'])
  expect(short.next).toBeUndefined()
  // The request timeout takes any positive duration, under either spelling.
  const request = await refused(['node', 'list', '--request-timeout', '2min'])
  expect(request.next).toEqual(['opencove node list --request-timeout 2m'])
  const earlier = await refused(['node', 'list', '--timeout', '90sec'])
  expect(earlier.next).toEqual(['opencove node list --timeout 90s'])
  await expectNextParses([...request.next, ...earlier.next])
})

it.each([[[]], [['--wait']]])(
  'agent prompt %j keeps its delivery timeout message and offers no command',
  async extra => {
    const error = await refused([
      'agent',
      'prompt',
      '--node',
      'Helper',
      'status?',
      ...extra,
      '--timeout',
      '2min',
    ])
    expect(error.message).toBe(
      'The delivery timeout must be a whole number of milliseconds from 1ms to 60s.',
    )
    expect(error.next).toBeUndefined()
  },
)

it('reads h as hours, as every other duration unit', () => {
  expect(durationMs('1h')).toBe(3_600_000)
  expect(durationMs('1.5h')).toBe(5_400_000)
})

it('refuses a number that is none as before, and a duration that is none before anything else', async () => {
  expect((await refused(['node', 'list', '--limit', 'abc'])).message).toBe(
    'Invalid number for --limit',
  )
  const both = await refused(['node', 'list', '--timeout', 'abc', '--request-timeout', '5s'])
  expect(both.message).toContain('--timeout abc is not a duration')
})

it('a value that is no duration names the forms that work, offering nothing', async () => {
  const error = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', 'abc'])
  expect(error.message).toBe(
    '--timeout abc is not a duration: use a number with ms, s, m or h, e.g. 30s, 2m or 1h; a bare number is milliseconds.',
  )
  expect(error.next).toBeUndefined()
})

it('prints a budget in the unit a person reads', () => {
  expect([250, 999, 1000, 1500, 90_000, 120_000, 600_000].map(durationText)).toEqual([
    '250ms',
    '999ms',
    '1s',
    '1.5s',
    '90s',
    '2m',
    '10m',
  ])
})
