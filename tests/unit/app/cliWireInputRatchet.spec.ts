// @vitest-environment node
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { commands } from '../../../src/app/cli/commands'
import { GATED_INPUT_FIELDS, GATED_INPUT_VALUES } from '../../../src/app/cli/core/wireFeatures'
import { wireInputManifest, type WireInputManifest } from '../../support/wireInputManifest'

/**
 * A newer CLI talks to an older Worker (a remote Worker, or a local one that survived an app
 * update). Every input key the released Worker lacks must be gated, or that Worker refuses the
 * request (strict input) or drops the key and runs without it (a `dryRun` that writes).
 *
 * The baseline is regenerated only at a release, on the release commit:
 *   OPENCOVE_WIRE_BASELINE_FROM=$(git rev-parse HEAD) \
 *     pnpm exec vitest run --maxWorkers=2 tests/unit/app/cliWireInputRatchet.spec.ts
 * then `pnpm exec prettier --write` the fixture, and GATED_INPUT_FIELDS / GATED_INPUT_VALUES may
 * shrink to the fields and values added after it.
 */
const BASELINE_PATH = join(__dirname, 'fixtures/wireInputKeys.baseline.json')
const live = wireInputManifest(CONTROL_SURFACE_OPERATIONS as never)
const writeFrom = process.env.OPENCOVE_WIRE_BASELINE_FROM

/** Keys that the released Worker reads although its schema took any value and so named none. */
const RELEASED_KEYS_WITHOUT_SCHEMA: Record<string, readonly string[]> = {
  'filesystem.writeFileText': ['content', 'overwrite', 'uri'],
}

function readBaseline(): { commit: string; operations: WireInputManifest } {
  return JSON.parse(readFileSync(BASELINE_PATH, 'utf8'))
}

function cliSources(dir = join(__dirname, '../../../src/app/cli')): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return cliSources(path)
    }
    return path.endsWith('.ts') ? [readFileSync(path, 'utf8')] : []
  })
}

describe('wire inputs a released Worker lacks', () => {
  it('match the released baseline (writes it when OPENCOVE_WIRE_BASELINE_FROM is set)', () => {
    if (writeFrom) {
      const header = {
        $comment:
          'Top-level input keys of every Control Surface operation in the last released Worker. Regenerated only at a release; see tests/unit/app/cliWireInputRatchet.spec.ts.',
        commit: writeFrom,
      }
      writeFileSync(BASELINE_PATH, JSON.stringify({ ...header, operations: live }, null, 2) + '\n')
    }
    const baseline = readBaseline()
    expect(baseline.commit).toMatch(/^[0-9a-f]{40}$/)
    expect(Object.keys(baseline.operations).length).toBeGreaterThan(100)
  })

  it('every input key the baseline lacks, on an operation it has, is in GATED_INPUT_FIELDS', () => {
    const { operations: baseline } = readBaseline()
    const missing: string[] = []
    for (const [id, shape] of Object.entries(live)) {
      const old = baseline[id]
      if (!old) {
        continue
      } // A new operation: its command requires operation discovery.
      const released = [...old.keys, ...(RELEASED_KEYS_WITHOUT_SCHEMA[id] ?? [])]
      for (const key of shape.keys) {
        if (!released.includes(key) && !GATED_INPUT_FIELDS[id as never]?.[key]) {
          missing.push(`${id}.${key}`)
        }
      }
    }
    expect(
      missing,
      `Add each operation.field below to GATED_INPUT_FIELDS in src/app/cli/core/wireFeatures.ts ` +
        `(usually with the current generation's flag), or an older Worker refuses or drops it`,
    ).toEqual([])
  })

  it('GATED_INPUT_FIELDS names only keys the baseline lacks and the registry has', () => {
    const { operations: baseline } = readBaseline()
    const stale = Object.entries(GATED_INPUT_FIELDS).flatMap(([id, fields]) =>
      Object.keys(fields ?? {})
        .filter(
          key =>
            !baseline[id] ||
            baseline[id].keys.includes(key) ||
            !live[id] ||
            !live[id].keys.includes(key),
        )
        .map(key => `${id}.${key}`),
    )
    expect(
      stale,
      'Remove these rows: the released Worker accepts them, or no input has them',
    ).toEqual([])
  })

  it('every value the baseline lacks, for a fixed-value key it has, is in GATED_INPUT_VALUES', () => {
    const { operations: baseline } = readBaseline()
    const missing: string[] = []
    for (const [id, shape] of Object.entries(live)) {
      for (const [key, values] of Object.entries(shape.values ?? {})) {
        const old = baseline[id]?.values?.[key]
        if (!old) {
          continue
        } // A new operation or key is gated above; a key that took any value still does.
        for (const value of values) {
          if (!old.includes(value) && !GATED_INPUT_VALUES[id as never]?.[key]?.[value]) {
            missing.push(`${id}.${key}=${value}`)
          }
        }
      }
    }
    expect(
      missing,
      'Add each operation.field=value below to GATED_INPUT_VALUES in src/app/cli/core/wireFeatures.ts, ' +
        'or an older Worker refuses it as invalid input',
    ).toEqual([])
  })

  it('GATED_INPUT_VALUES names only values the baseline lacks and the registry has', () => {
    const { operations: baseline } = readBaseline()
    const stale = Object.entries(GATED_INPUT_VALUES).flatMap(([id, fields]) =>
      Object.entries(fields ?? {}).flatMap(([key, values]) =>
        Object.keys(values)
          .filter(value => {
            const old = baseline[id]?.values?.[key]
            return !old || old.includes(value) || !live[id]?.values?.[key]?.includes(value)
          })
          .map(value => `${id}.${key}=${value}`),
      ),
    )
    expect(
      stale,
      'Remove these rows: the released Worker accepts them, or no input has them',
    ).toEqual([])
  })

  it('every new operation the CLI sends is discovered before it is sent', () => {
    const { operations: baseline } = readBaseline()
    const source = cliSources().join('\n')
    const sent = Object.keys(live).filter(id => !baseline[id] && source.includes(`'${id}'`))
    expect(sent).toContain('agent.reload')
    const undiscovered = sent.filter(id => {
      // The dispatcher checks discovery through the first command that owns the operation.
      const owner = commands.find(
        c => c.operation === id || c.operationAliases?.includes(id as never),
      )
      // A command that mostly sends a released operation checks its one new operation itself.
      const explicit = new RegExp(
        `requireWorkerOperation\\([^()]*'${id.replaceAll('.', '\\.')}'\\)`,
      ).test(source)
      return owner?.requireOperationDiscovery !== true && !explicit
    })
    expect(
      undiscovered,
      'An older Worker lacks these operations: set requireOperationDiscovery on the command that owns each, or call requireWorkerOperation before sending it',
    ).toEqual([])
  })
})
