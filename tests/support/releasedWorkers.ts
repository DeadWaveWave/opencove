import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { WireInputManifest } from './wireInputManifest'

export const WIRE_RELEASES_DIR = 'tests/unit/app/fixtures/wireInputKeys'

/** What the Worker of a release takes and says: the peer that a newer CLI must still work with. */
export interface ReleasedWorker {
  version: string
  /** The boolean features it advertises in `system.capabilities`. */
  features: string[]
  operations: WireInputManifest
}

/** The Worker of each supported minor release, oldest first. */
export function readReleasedWorkers(): ReleasedWorker[] {
  const directory = join(__dirname, '../..', WIRE_RELEASES_DIR)
  return readdirSync(directory)
    .map(name => JSON.parse(readFileSync(join(directory, name), 'utf8')) as ReleasedWorker)
    .sort((a, b) => a.version.localeCompare(b.version, undefined, { numeric: true }))
}
