import { expect, it } from 'vitest'
import { capacityCases, CLEAR_SEEDS, minimizeClearCase, replayCases, type ClearCase } from './cases'
import { runClearCase } from './run'

/**
 * Registers the capacity property for one seed (1-based position in CLEAR_SEEDS). Every seed has its
 * own `claudeClearCapacityProperty.seed<n>.spec.ts`, so the seeds run in parallel instead of holding
 * one worker for minutes after the rest of the suite is done.
 *
 * The limit per seed is 600 s. A seed takes 32 to 33 s of CPU without coverage. Under coverage on
 * the CI runner (the push run on main) instrumented code runs about four times slower: a seed took
 * up to 250 s in seven runs on 2026-11-14 and 2026-11-15, before `ClaudeJournalProof` was linear.
 */
export function testCapacitySeed(position: number): void {
  const seed = CLEAR_SEEDS[position - 1]
  it(`preserves capacity safety and liveness for seed ${seed}`, async () => {
    let failed = 0,
      unsafe = 0,
      lockout = 0,
      steps = 0,
      first: ClearCase | undefined
    const cases = [...capacityCases(seed), ...replayCases(seed)]
    for (const value of cases) {
      // oxlint-disable-next-line no-await-in-loop -- invocation-local fixture and exact delivery order
      const result = await runClearCase(value)
      steps += result.steps
      if (result.errors.length) {
        failed++
        first ??= value
      }
      if (result.errors.some(e => !e.reason.includes('lockout'))) {
        unsafe++
      }
      if (result.errors.some(e => e.reason.includes('lockout'))) {
        lockout++
      }
    }
    process.stdout.write(
      JSON.stringify({ seed, capacitySequences: cases.length, steps, failed, unsafe, lockout }) +
        '\n',
    )
    const minimal = first
      ? await minimizeClearCase(first, async value => (await runClearCase(value)).errors.length > 0)
      : undefined
    expect(
      failed,
      JSON.stringify(
        { minimal, evidence: minimal ? await runClearCase(minimal) : undefined },
        null,
        2,
      ),
    ).toBe(0)
  }, 600_000)
}
