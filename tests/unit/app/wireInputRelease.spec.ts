// @vitest-environment node
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerSystemHandlers } from '../../../src/app/main/controlSurface/handlers/systemHandlers'
import { GATED_INPUT_FIELDS, GATED_INPUT_VALUES } from '../../../src/app/cli/core/wireFeatures'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import type { ControlSurfaceCapabilitiesResult } from '../../../src/shared/contracts/dto'
import { WIRE_RELEASES_DIR, type ReleasedWorker } from '../../support/releasedWorkers'
import { wireInputManifest } from '../../support/wireInputManifest'

/** The features that this Worker advertises when everything it can offer is there. */
async function advertisedFeatures(): Promise<string[]> {
  const surface = createControlSurface()
  const yes = async () => true
  // The lineage features are advertised beside this operation of another module.
  surface.register('node.resolveCallerSelector', {
    kind: 'query',
    validate: payload => payload,
    handle: async () => null,
    defaultErrorCode: 'common.unexpected',
  })
  registerSystemHandlers(surface, {
    appVersion: null,
    hasEventStream: true,
    hasBoundedAgentSpawning: yes,
    hasNodeLineage: yes,
    hasTerminalScrollbackCheckpoint: yes,
  })
  const answer = await surface.invoke({ now: () => new Date(0), capabilities: {} } as never, {
    kind: 'query',
    id: 'system.capabilities',
    payload: null,
  })
  const { features } = (answer as { value: ControlSurfaceCapabilitiesResult }).value
  return Object.entries(features)
    .filter(([, value]) => value === true)
    .map(([name]) => name)
    .sort()
}

it('advertises the flag of every gated input (writes the file of a release on request)', async () => {
  const features = await advertisedFeatures()
  const flags = [
    ...Object.values(GATED_INPUT_FIELDS).flatMap(fields => Object.values(fields ?? {})),
    ...Object.values(GATED_INPUT_VALUES).flatMap(fields =>
      Object.values(fields ?? {}).flatMap(values => Object.values(values)),
    ),
  ].map(gate => (typeof gate === 'string' ? gate : gate.feature))
  expect(features).toEqual(expect.arrayContaining(flags))

  const version = process.env.OPENCOVE_WIRE_RELEASE
  if (version) {
    const operations = wireInputManifest(CONTROL_SURFACE_OPERATIONS as never)
    const release: ReleasedWorker = { version, features, operations }
    writeFileSync(
      join(WIRE_RELEASES_DIR, `${version}.json`),
      `${JSON.stringify(release, null, 2)}\n`,
    )
  }
})
