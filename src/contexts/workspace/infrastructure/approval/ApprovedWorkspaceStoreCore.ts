import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import process from 'node:process'

const STORE_VERSION = 1

interface ApprovedWorkspaceSnapshot {
  version: number
  roots: string[]
}

function normalizeResolvedPathForComparison(pathValue: string): string {
  const normalized = resolve(pathValue)
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

async function toCanonicalPathEvenIfMissing(pathValue: string): Promise<string> {
  const normalized = resolve(pathValue)

  try {
    return await fs.realpath(normalized)
  } catch {
    // Walk up the directory chain until we can resolve an existing parent. This lets us
    // canonicalize paths that do not exist yet (e.g. `.opencove/worktrees`) while still
    // handling macOS `/var` -> `/private/var` style symlinks.
    const parentCandidates: string[] = []
    let current = normalized
    let parent = dirname(current)

    while (parent !== current) {
      parentCandidates.push(parent)
      current = parent
      parent = dirname(current)
    }

    const resolvedParents = await Promise.all(
      parentCandidates.map(async candidate => {
        try {
          return await fs.realpath(candidate)
        } catch {
          return null
        }
      }),
    )

    for (let index = 0; index < parentCandidates.length; index += 1) {
      const realParent = resolvedParents[index]
      if (!realParent) {
        continue
      }

      const suffix = relative(parentCandidates[index], normalized)
      return resolve(realParent, suffix)
    }

    return normalized
  }
}

async function normalizePathForComparison(pathValue: string): Promise<string> {
  const canonical = await toCanonicalPathEvenIfMissing(pathValue)
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical
}

function isPathWithinRoot(rootPath: string, targetPath: string): boolean {
  const relativePath = relative(rootPath, targetPath)

  if (relativePath === '') {
    return true
  }

  if (relativePath === '..') {
    return false
  }

  if (relativePath.startsWith(`..${sep}`)) {
    return false
  }

  if (isAbsolute(relativePath)) {
    return false
  }

  return true
}

async function readSnapshot(filePath: string): Promise<ApprovedWorkspaceSnapshot | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return null
    }

    const record = parsed as { version?: unknown; roots?: unknown }
    const version = typeof record.version === 'number' ? record.version : null
    const roots = Array.isArray(record.roots) ? record.roots : null

    if (version !== STORE_VERSION || !roots) {
      return null
    }

    const normalizedRoots = roots
      .filter((value): value is string => typeof value === 'string')
      .map(value => value.trim())
      .filter(value => value.length > 0)

    return { version, roots: normalizedRoots }
  } catch {
    return null
  }
}

function fileIdentity(stat: Stats): string {
  return `${stat.mtimeMs}:${stat.size}:${stat.ino}`
}

async function readFileIdentity(filePath: string): Promise<string | null> {
  try {
    return fileIdentity(await fs.stat(filePath))
  } catch {
    return null
  }
}

async function writeSnapshot(filePath: string, roots: string[]): Promise<string | null> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`
  try {
    await fs.mkdir(dirname(filePath), { recursive: true })
    const payload: ApprovedWorkspaceSnapshot = { version: STORE_VERSION, roots }
    await fs.writeFile(temporaryPath, `${JSON.stringify(payload)}\n`, 'utf8')
    // Stat our inode before publishing it: another process may replace the target
    // immediately after rename, and its identity must not be mistaken for ours.
    const identity = await readFileIdentity(temporaryPath)
    await fs.rename(temporaryPath, filePath)
    return identity
  } catch {
    // ignore persistence failures (permissions, read-only disks, etc.)
    return null
  } finally {
    await fs.unlink(temporaryPath).catch(() => undefined)
  }
}

function isApprovedOrCovered(approvedRoots: ReadonlySet<string>, rootPath: string): boolean {
  let current = rootPath
  for (;;) {
    if (approvedRoots.has(current)) {
      return true
    }
    const parent = dirname(current)
    if (parent === current) {
      return false
    }
    current = parent
  }
}

export interface ApprovedWorkspaceStore {
  registerRoot: (rootPath: string) => Promise<void>
  /**
   * Approves many roots with one snapshot write. A root already approved, or inside an approved
   * root, is skipped: it changes no answer of `isPathApproved`.
   */
  registerRoots?: (rootPaths: string[]) => Promise<void>
  isPathApproved: (targetPath: string) => Promise<boolean>
}

// `persist: false` records a root another process has already persisted (the reachable Worker
// is the file's writer), so this process only needs it in its cache.
export interface CacheableApprovedWorkspaceStore extends ApprovedWorkspaceStore {
  registerRoot: (rootPath: string, options?: { persist: boolean }) => Promise<void>
}

export function createApprovedWorkspaceStoreForPath(
  storePath: string,
): CacheableApprovedWorkspaceStore {
  const approvedRoots = new Set<string>()
  let loadPromise: Promise<void> | null = null
  let lastReadIdentity: string | null = null
  let pendingIo = Promise.resolve()

  // The reachable Worker owns writes, including overlapping approval requests.
  // Serialize this store's read/merge/replace operations across async gaps.
  const enqueueIo = (operation: () => Promise<void>): Promise<void> => {
    const next = pendingIo.then(operation)
    pendingIo = next.catch(() => undefined)
    return next
  }

  const mergeSnapshot = async (): Promise<void> => {
    const snapshot = await readSnapshot(storePath)
    if (snapshot) {
      const normalizedRoots = await Promise.all(
        snapshot.roots.map(root => normalizePathForComparison(root)),
      )
      normalizedRoots.forEach(root => approvedRoots.add(root))
    }
  }

  const refreshIfChanged = (): Promise<void> =>
    enqueueIo(async () => {
      const identity = await readFileIdentity(storePath)
      if (identity === lastReadIdentity) {
        return
      }
      // Record the identity observed before the read. A concurrent replace can
      // cause one extra refresh, but cannot hide a newer file behind an old cache.
      await mergeSnapshot()
      lastReadIdentity = identity
    })

  const loadOnce = async (): Promise<void> => {
    if (loadPromise) {
      return await loadPromise
    }

    loadPromise = refreshIfChanged()

    return await loadPromise
  }

  const persist = async (): Promise<void> => {
    await mergeSnapshot()
    lastReadIdentity = await writeSnapshot(storePath, [...approvedRoots])
  }

  const contains = (targetPath: string): boolean => {
    for (const root of approvedRoots) {
      if (isPathWithinRoot(root, targetPath)) {
        return true
      }
    }
    return false
  }

  return {
    registerRoot: async (rootPath, options) => {
      const trimmed = rootPath.trim()
      if (trimmed.length === 0) {
        return
      }

      await loadOnce()

      const normalized = await normalizePathForComparison(trimmed)
      if (options?.persist === false) {
        approvedRoots.add(normalized)
        return
      }

      await enqueueIo(async () => {
        if (approvedRoots.has(normalized)) {
          return
        }
        approvedRoots.add(normalized)
        await persist()
      })
    },
    registerRoots: async rootPaths => {
      const trimmed = [...new Set(rootPaths.map(rootPath => rootPath.trim()))].filter(
        rootPath => rootPath.length > 0,
      )
      if (trimmed.length === 0) {
        return
      }

      await loadOnce()

      const normalized = [...new Set(await Promise.all(trimmed.map(normalizePathForComparison)))]
      // Shortest first, so a root inside another new root is covered by it. Each check walks the
      // path's ancestors against the set: no pairwise comparison between roots.
      normalized.sort((left, right) => left.length - right.length)
      await enqueueIo(async () => {
        let added = false
        for (const rootPath of normalized) {
          if (isApprovedOrCovered(approvedRoots, rootPath)) {
            continue
          }
          approvedRoots.add(rootPath)
          added = true
        }
        if (added) {
          await persist()
        }
      })
    },
    isPathApproved: async targetPath => {
      const trimmed = targetPath.trim()
      if (trimmed.length === 0) {
        return false
      }

      await loadOnce()

      const resolvedTarget = normalizeResolvedPathForComparison(trimmed)
      if (contains(resolvedTarget)) {
        return true
      }

      await refreshIfChanged()
      if (contains(resolvedTarget)) {
        return true
      }

      const canonicalTarget = await normalizePathForComparison(trimmed)
      return canonicalTarget !== resolvedTarget && contains(canonicalTarget)
    },
  }
}
