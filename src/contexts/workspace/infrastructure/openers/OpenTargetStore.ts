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

export interface OpenTargetStoreFs {
  readFile: (path: string, encoding: 'utf8') => Promise<string>
  writeFile: (path: string, data: string, encoding: 'utf8') => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  rm: (path: string, options: { force: true }) => Promise<void>
  mkdir: (path: string, options: { recursive: true }) => Promise<unknown>
}

// Looked up per call, so importing this module never touches the fs bindings.
const defaultFs: OpenTargetStoreFs = {
  readFile: (path, encoding) => readFile(path, encoding),
  writeFile: (path, data, encoding) => writeFile(path, data, encoding),
  rename: (from, to) => rename(from, to),
  rm: (path, options) => rm(path, options),
  mkdir: (path, options) => mkdir(path, options),
}

export function createOpenTargetStoreForPath(
  filePath: string | (() => string),
  fs: OpenTargetStoreFs = defaultFs,
): OpenTargetStore {
  const resolvePath = typeof filePath === 'function' ? filePath : () => filePath
  // Reads and writes share one queue, so a read that finds a corrupt file can never move aside a
  // good file that a write has just put in place. Two Settings windows: the last writer wins; the
  // list is device-local and has one user, so there is no merge or revision check.
  let queue: Promise<unknown> = Promise.resolve()
  // True from the moment a corrupt file is set aside until the next successful write; reads only
  // report it, so the Space menu's reads can neither show nor clear it.
  let recovered = false

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task)
    queue = next.catch(() => undefined)
    return next
  }

  const readNow = async (): Promise<ReadOpenTargetsResult> => {
    const path = resolvePath()
    let raw: string
    try {
      raw = await fs.readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
        return { targets: [], recoveredFromCorruption: recovered }
      }
      // A file that cannot be read now (a virus scanner holding it) is not an empty list.
      throw error
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      parsed = undefined
    }

    if (!isOpenTargetStoreDocument(parsed)) {
      recovered = true
      await fs.rename(path, `${path}.corrupt-${Date.now()}`).catch(() => undefined)
    }

    return {
      targets: normalizeStoredOpenTargets(parsed),
      recoveredFromCorruption: recovered,
    }
  }

  const writeNow = async (targets: OpenTarget[]): Promise<void> => {
    const path = resolvePath()
    await fs.mkdir(dirname(path), { recursive: true })
    const tempPath = `${path}.tmp-${randomUUID()}`
    try {
      await fs.writeFile(
        tempPath,
        `${JSON.stringify({ version: OPEN_TARGET_STORE_VERSION, targets }, null, 2)}\n`,
        'utf8',
      )
      await fs.rename(tempPath, path)
      recovered = false
    } finally {
      await fs.rm(tempPath, { force: true }).catch(() => undefined)
    }
  }

  return {
    read: () => enqueue(readNow),
    write: targets => enqueue(() => writeNow(targets)),
  }
}

export function createOpenTargetStore(): OpenTargetStore {
  return createOpenTargetStoreForPath(() => resolve(app.getPath('userData'), 'open-targets.json'))
}
