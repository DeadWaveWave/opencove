// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { commands } from '../../../src/app/cli/commands'
import { GATED_INPUT_FIELDS, GATED_INPUT_VALUES } from '../../../src/app/cli/core/wireFeatures'
import { OLDEST_SUPPORTED_PEER_VERSION } from '../../../src/shared/compat/peerVersion'
import { readReleasedWorkers, WIRE_RELEASES_DIR } from '../../support/releasedWorkers'
import { wireInputManifest } from '../../support/wireInputManifest'

/**
 * A newer CLI talks to an older Worker (a remote Worker, or a local one that survived an app
 * update). Every input key that a supported Worker lacks must be gated, or that Worker refuses the
 * request (strict input) or drops the key and runs without it (a `dryRun` that writes).
 *
 * One file per minor release that the CLI still works with. The first test names the file that is
 * missing when a release is prepared, and the command that writes it, and the one to delete when
 * `peerSupport.oldest` moves on.
 */
const live = wireInputManifest(CONTROL_SURFACE_OPERATIONS as never)
const releases = readReleasedWorkers()
const each = releases.map(release => [release.version, release] as const)
const version = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')).version

/** Keys that the released Workers read although their schema took any value and so named none. */
const RELEASED_KEYS_WITHOUT_SCHEMA: Record<string, readonly string[]> = {
  'filesystem.writeFileText': ['content', 'overwrite', 'uri'],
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

describe('wire inputs that a supported older Worker lacks', () => {
  it('are compared against each minor release that the CLI works with', () => {
    const changelog = readFileSync(join(__dirname, '../../../CHANGELOG.md'), 'utf8')
    const minors = [...changelog.matchAll(/^## \[(\d+\.\d+\.0)\]/gm)].map(match => match[1])
    const supported = minors.slice(0, minors.indexOf(OLDEST_SUPPORTED_PEER_VERSION) + 1).reverse()
    expect(
      releases.map(release => release.version),
      `Delete a file of ${WIRE_RELEASES_DIR} whose release is no longer supported, and write the one ` +
        `of the release that is being prepared: OPENCOVE_WIRE_RELEASE=${version} pnpm exec vitest run ` +
        'tests/unit/app/wireInputRelease.spec.ts',
    ).toEqual(supported)
  })

  it.each(each)('every input key that %s lacks is in GATED_INPUT_FIELDS', (_version, release) => {
    const missing: string[] = []
    for (const [id, shape] of Object.entries(live)) {
      const old = release.operations[id]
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
        `(with a flag that no release advertises yet), or an older Worker refuses or drops it`,
    ).toEqual([])
  })

  it('GATED_INPUT_FIELDS names only keys that a release lacks and the registry has', () => {
    const stale = Object.entries(GATED_INPUT_FIELDS).flatMap(([id, fields]) =>
      Object.keys(fields ?? {})
        .filter(
          key =>
            !live[id]?.keys.includes(key) ||
            !releases.some(({ operations }) => operations[id]?.keys.includes(key) === false),
        )
        .map(key => `${id}.${key}`),
    )
    expect(
      stale,
      'Remove these rows: every supported Worker accepts them, or no input has',
    ).toEqual([])
  })

  it.each(each)(
    'every value that %s lacks, for a fixed-value key it has, is in GATED_INPUT_VALUES',
    (_version, release) => {
      const missing: string[] = []
      for (const [id, shape] of Object.entries(live)) {
        for (const [key, values] of Object.entries(shape.values ?? {})) {
          const old = release.operations[id]?.values?.[key]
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
    },
  )

  it('GATED_INPUT_VALUES names only values that a release lacks and the registry has', () => {
    const stale = Object.entries(GATED_INPUT_VALUES).flatMap(([id, fields]) =>
      Object.entries(fields ?? {}).flatMap(([key, values]) =>
        Object.keys(values)
          .filter(
            value =>
              !live[id]?.values?.[key]?.includes(value) ||
              !releases.some(
                ({ operations }) => operations[id]?.values?.[key]?.includes(value) === false,
              ),
          )
          .map(value => `${id}.${key}=${value}`),
      ),
    )
    expect(
      stale,
      'Remove these rows: every supported Worker accepts them, or no input has',
    ).toEqual([])
  })

  // 0.6.0 and 0.7.0 advertise controlSurfaceInputsV2: behind it, session.stopNode of these Workers
  // dropped a precondition that came later.
  it.each(each)('%s advertises no flag of a key or value that it lacks', (_version, release) => {
    const untrue: string[] = []
    for (const [id, fields] of Object.entries(GATED_INPUT_FIELDS)) {
      for (const [key, gate] of Object.entries(fields ?? {})) {
        const flag = typeof gate === 'string' ? gate : gate.feature
        if (
          release.operations[id]?.keys.includes(key) === false &&
          release.features.includes(flag)
        ) {
          untrue.push(`${id}.${key}: ${flag}`)
        }
      }
    }
    for (const [id, fields] of Object.entries(GATED_INPUT_VALUES)) {
      for (const [key, values] of Object.entries(fields ?? {})) {
        for (const [value, flag] of Object.entries(values)) {
          if (
            release.operations[id]?.values?.[key]?.includes(value) === false &&
            release.features.includes(flag)
          ) {
            untrue.push(`${id}.${key}=${value}: ${flag}`)
          }
        }
      }
    }
    expect(untrue, 'Give each a new flag in wireFeatures.ts and systemHandlers.ts').toEqual([])
  })

  it('every new operation the CLI sends is discovered before it is sent', () => {
    const source = cliSources().join('\n')
    const isNew = (id: string) => releases.some(({ operations }) => !operations[id])
    const sent = Object.keys(live).filter(id => isNew(id) && source.includes(`'${id}'`))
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
