// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { CLEAR_SEEDS, capacityCases, replayCases } from '../../support/claudeClearProperty/cases'

it('runs every seed, each in its own spec file', () => {
  const files = CLEAR_SEEDS.map((_, n) => `claudeClearCapacityProperty.seed${n + 1}.spec.ts`)
  expect(
    readdirSync(__dirname)
      .filter(name => name.startsWith('claudeClearCapacityProperty.seed'))
      .sort(),
  ).toEqual(files.toSorted())
  for (const [n, file] of files.entries()) {
    expect(readFileSync(join(__dirname, file), 'utf8')).toContain(`\ntestCapacitySeed(${n + 1})\n`)
  }
})
it('crosses twice each journal bound with histories, receipts, unknown captures and tied Starts', () => {
  const all = CLEAR_SEEDS.flatMap(seed => [...capacityCases(seed), ...replayCases(seed)])
  expect(all).toHaveLength(445)
  expect(all.some(c => c.events.filter(e => e.duplicate).length >= 12)).toBe(true)
  expect(
    all.some(
      c => c.events.filter(e => ['Stop', 'UserPromptSubmit'].includes(e.name ?? '')).length > 2048,
    ),
  ).toBe(true)
  expect(all.some(c => c.events.filter(e => e.id === 'A' && e.name === 'Stop').length >= 256)).toBe(
    true,
  )
  expect(all.some(c => c.events.filter(e => e.id === 'B' && e.name === 'Stop').length >= 256)).toBe(
    true,
  )
  expect(all.some(c => c.events.filter(e => e.kind === 'capture').length >= 128)).toBe(true)
  expect(all.some(c => c.events.filter(e => e.name === 'SessionStart').length > 512)).toBe(true)
  expect(
    all.some(
      c =>
        c.events.filter(e => e.name === 'SessionStart').length > 512 &&
        c.events.some(e => e.id === 'A' && e.name === 'SessionStart' && e.at === 5000),
    ),
  ).toBe(true)
  expect(
    all.some(c => c.events.filter(e => e.name === 'SessionStart' && e.at === 110).length === 2),
  ).toBe(true)
})
