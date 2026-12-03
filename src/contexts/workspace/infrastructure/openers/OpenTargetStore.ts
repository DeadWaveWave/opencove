import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { app } from 'electron'
import type { OpenTarget, ReadOpenTargetsResult } from '../../../../shared/contracts/dto'
import {
  OPEN_TARGET_STORE_VERSION,
  isOpenTargetStoreDocument,
  normalizeStoredOpenTargets,
} from '../../domain/openTarget'

/**
 * The only place executable "Open in" definitions live: a device-local file owned by Main, written
 * through one desktop-only IPC channel. It is not part of the synced app state, so a Worker, the
 * Web UI or a control-surface client can never put a program here.
 */
export interface OpenTargetStore {
  read: () => Promise<ReadOpenTargetsResult>
  write: (targets: OpenTarget[]) => Promise<void>
}

export function createOpenTargetStoreForPath(filePath: string | (() => string)): OpenTargetStore {
  const resolvePath = typeof filePath === 'function' ? filePath : () => filePath
  let pendingWrite: Promise<unknown> = Promise.resolve()
  let recoveredPending = false

  const setCorruptFileAside = async (path: string): Promise<void> => {
    recoveredPending = true
    await rename(path, `${path}.corrupt-${Date.now()}`).catch(() => undefined)
  }

  const read = async (): Promise<ReadOpenTargetsResult> => {
    const path = resolvePath()
    let raw: string
    try {
      raw = await readFile(path, 'utf8')
    } catch {
      return { targets: [], recoveredFromCorruption: false }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }

    if (!isOpenTargetStoreDocument(parsed)) {
      await setCorruptFileAside(path)
    }

    const recoveredFromCorruption = recoveredPending
    recoveredPending = false
    return {
      targets: normalizeStoredOpenTargets(parsed),
      recoveredFromCorruption,
    }
  }

  const write = (targets: OpenTarget[]): Promise<void> => {
    const run = async (): Promise<void> => {
      const path = resolvePath()
      await mkdir(dirname(path), { recursive: true })
      const tempPath = `${path}.tmp-${randomUUID()}`
      try {
        await writeFile(
          tempPath,
          `${JSON.stringify({ version: OPEN_TARGET_STORE_VERSION, targets }, null, 2)}\n`,
          'utf8',
        )
        await rename(tempPath, path)
        recoveredPending = false
      } finally {
        await rm(tempPath, { force: true }).catch(() => undefined)
      }
    }

    const next = pendingWrite.then(run, run)
    pendingWrite = next.catch(() => undefined)
    return next
  }

  return { read, write }
}

export function createOpenTargetStore(): OpenTargetStore {
  return createOpenTargetStoreForPath(() => resolve(app.getPath('userData'), 'open-targets.json'))
}
