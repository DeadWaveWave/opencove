// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { commands } from '../../../src/app/cli/commands'
import { durationText, waitBudgetGiven } from '../../../src/app/cli/core/waitBudget'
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
  ['1h', '60m'],
  ['2hrs', '120m'],
])('a duration spelled %s is offered as %s', async (typed, meant) => {
  const error = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', typed])
  expect(error.message).toContain(
    'a number with ms, s or m, e.g. 30s or 2m; a bare number is milliseconds',
  )
  expect(error.next).toEqual([`opencove terminal wait --node Tests --timeout ${meant}`])
  await expectNextParses(error.next)
})

it('a value that is no duration names the forms that work, offering nothing', async () => {
  const error = await refused(['terminal', 'wait', '--node', 'Tests', '--timeout', 'abc'])
  expect(error.message).toBe(
    '--timeout abc is not a duration: use a number with ms, s or m, e.g. 30s or 2m; a bare number is milliseconds.',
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
