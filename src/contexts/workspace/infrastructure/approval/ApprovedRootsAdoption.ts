// @compat-file approved-roots-startup-adoption
import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'
import { isApprovedWorkspaceFileReadable } from './ApprovedWorkspaceStoreCore'

const MARKER_VERSION = 1

interface AdoptionMarker {
  version: number
  adoptedAt: number
  /** Whether the approvals file Main can see existed when the adoption finished. */
  storeFile: boolean
}

export interface ApprovedRootsAdoption {
  /** True when the roots in persisted state were adopted and the approvals file was not lost since. */
  isComplete: () => Promise<boolean>
  markComplete: () => Promise<void>
}

async function readMarker(markerPath: string): Promise<AdoptionMarker | null> {
  try {
    const parsed = JSON.parse(await fs.readFile(markerPath, 'utf8')) as Partial<AdoptionMarker>
    return parsed.version === MARKER_VERSION && typeof parsed.adoptedAt === 'number'
      ? {
          version: MARKER_VERSION,
          adoptedAt: parsed.adoptedAt,
          storeFile: parsed.storeFile === true,
        }
      : null
  } catch {
    return null
  }
}

async function writeMarker(markerPath: string, marker: AdoptionMarker): Promise<void> {
  // Same pattern as the approvals file: a temporary file, then a rename, so a crash never leaves
  // a half-written marker.
  const temporaryPath = `${markerPath}.${randomUUID()}.tmp`
  try {
    await fs.mkdir(dirname(markerPath), { recursive: true })
    await fs.writeFile(temporaryPath, `${JSON.stringify(marker)}\n`, 'utf8')
    await fs.rename(temporaryPath, markerPath)
  } finally {
    await fs.unlink(temporaryPath).catch(() => undefined)
  }
}

/**
 * Persisted state is data, so it never approves a root on its own (#889). The one exception is the
 * adoption of state written before that rule: Main approves those roots once and records it here,
 * in a file only Main writes. When the approvals file Main can see (`storePath`) is missing or
 * unreadable after having existed, a disk fault must not make the person approve every project
 * again, so the adoption runs again (#210). A remote Worker's file is out of sight: `storePath` null.
 */
export function createApprovedRootsAdoptionMarker(options: {
  markerPath: string
  storePath: string | null
}): ApprovedRootsAdoption {
  const { markerPath, storePath } = options
  return {
    isComplete: async () => {
      const marker = await readMarker(markerPath)
      if (!marker) {
        return false
      }
      if (storePath === null) {
        return true
      }
      const readable = await isApprovedWorkspaceFileReadable(storePath)
      if (marker.storeFile && !readable) {
        return false
      }
      if (!marker.storeFile && readable) {
        await writeMarker(markerPath, { ...marker, storeFile: true })
      }
      return true
    },
    markComplete: async () => {
      const storeFile = storePath !== null && (await isApprovedWorkspaceFileReadable(storePath))
      await writeMarker(markerPath, { version: MARKER_VERSION, adoptedAt: Date.now(), storeFile })
    },
  }
}
