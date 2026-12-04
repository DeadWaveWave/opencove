import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Stats } from 'node:fs'
import nodePath from 'node:path'
import process from 'node:process'

const STORE_VERSION = 1
// Writes mark the file as holding exact on-disk spellings (#901). A file without it was written by
// a build that lowercased entries on win32 (or by an older build that dropped the field).
const EXACT_SPELLING = 'exact'

interface ApprovedWorkspaceSnapshot {
  version: number
  // @compat approved-roots-folded-spelling
  exact: boolean
  roots: string[]
  // @compat approved-roots-folded-spelling
  /** Pre-change (case-folded) entries that could not be resolved yet; only read from an exact file. */
  pending: string[]
}

export interface ApprovedWorkspaceStoreOptions {
  /** Which path rules apply. Production passes `process.platform`; tests run the win32 rule on any host. */
  platform?: NodeJS.Platform
  realpath?: (path: string) => Promise<string>
  readdir?: (path: string) => Promise<string[]>
}

type PathApi = typeof nodePath.posix

/**
 * A path as the set compares it: resolved, with only the drive letter / UNC `\\host\share` prefix
 * folded on win32. Every other segment, the missing suffix included, keeps its spelling, so
 * containment is an exact segment-prefix test and never a case-insensitive `path.relative`.
 */
function toComparisonKey(api: PathApi, platform: NodeJS.Platform, resolved: string): string {
  if (platform !== 'win32') {
    return resolved
  }
  const { root } = api.parse(resolved)
  return root.toLowerCase() + resolved.slice(root.length)
}

function isKeyWithin(api: PathApi, rootKey: string, targetKey: string): boolean {
  if (targetKey === rootKey) {
    return true
  }
  return targetKey.startsWith(rootKey.endsWith(api.sep) ? rootKey : rootKey + api.sep)
}

async function toCanonicalPathEvenIfMissing(
  api: PathApi,
  realpath: (path: string) => Promise<string>,
  pathValue: string,
): Promise<string> {
  const normalized = api.resolve(pathValue)

  try {
    return await realpath(normalized)
  } catch {
    // Walk up the directory chain until we can resolve an existing parent. This lets us
    // canonicalize paths that do not exist yet (e.g. `.opencove/worktrees`) while still
    // handling macOS `/var` -> `/private/var` style symlinks.
    const parentCandidates: string[] = []
    let current = normalized
    let parent = api.dirname(current)

    while (parent !== current) {
      parentCandidates.push(parent)
      current = parent
      parent = api.dirname(current)
    }

    const resolvedParents = await Promise.all(
      parentCandidates.map(async candidate => {
        try {
          return await realpath(candidate)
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

      const suffix = api.relative(parentCandidates[index], normalized)
      return api.resolve(realParent, suffix)
    }

    return normalized
  }
}

async function readSnapshot(filePath: string): Promise<ApprovedWorkspaceSnapshot | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') {
      return null
    }

    const record = parsed as {
      version?: unknown
      // @compat approved-roots-folded-spelling
      spelling?: unknown
      roots?: unknown
      // @compat approved-roots-folded-spelling
      pendingFoldedRoots?: unknown
    }
    const version = typeof record.version === 'number' ? record.version : null
    const roots = Array.isArray(record.roots) ? record.roots : null

    if (version !== STORE_VERSION || !roots) {
      return null
    }

    const toEntries = (values: unknown[]): string[] =>
      values
        .filter((value): value is string => typeof value === 'string')
        .map(value => value.trim())
        .filter(value => value.length > 0)

    return {
      version,
      // @compat approved-roots-folded-spelling
      exact: record.spelling === EXACT_SPELLING,
      roots: toEntries(roots),
      // @compat approved-roots-folded-spelling
      pending: Array.isArray(record.pendingFoldedRoots) ? toEntries(record.pendingFoldedRoots) : [],
    }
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

export async function isApprovedWorkspaceFileReadable(filePath: string): Promise<boolean> {
  return (await readSnapshot(filePath)) !== null
}

async function writeSnapshot(
  filePath: string,
  roots: string[],
  pending: string[],
): Promise<string | null> {
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`
  try {
    await fs.mkdir(nodePath.dirname(filePath), { recursive: true })
    // An older build reads `roots` and drops the rest: a pending entry is then simply not approved.
    const payload = {
      version: STORE_VERSION,
      spelling: EXACT_SPELLING,
      roots,
      // @compat approved-roots-folded-spelling
      ...(pending.length > 0 ? { pendingFoldedRoots: pending } : {}),
    }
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

function isApprovedOrCovered(
  api: PathApi,
  approvedKeys: ReadonlyMap<string, string>,
  rootKey: string,
): boolean {
  let current = rootKey
  for (;;) {
    if (approvedKeys.has(current)) {
      return true
    }
    const parent = api.dirname(current)
    if (parent === current) {
      return false
    }
    current = parent
  }
}

export interface ApprovedWorkspaceStore {
  registerRoot: (rootPath: string) => Promise<void>
  /**
   * For the startup adoption only: like `registerRoot`, but it rejects when the root did not reach
   * the store that owns it (a failed file write, an unreachable Worker), so a marker is never
   * written over a root that was not approved.
   */
  registerRootOrThrow?: (rootPath: string) => Promise<void>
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
  registerRootOrThrow: (rootPath: string) => Promise<void>
}

// @compat approved-roots-folded-spelling
type FoldedResolution =
  | { state: 'resolved'; path: string }
  | { state: 'ambiguous' }
  | { state: 'pending' }

export function createApprovedWorkspaceStoreForPath(
  storePath: string,
  storeOptions: ApprovedWorkspaceStoreOptions = {},
): CacheableApprovedWorkspaceStore {
  const platform = storeOptions.platform ?? process.platform
  const api: PathApi = platform === 'win32' ? nodePath.win32 : nodePath.posix
  const realpath = storeOptions.realpath ?? ((path: string) => fs.realpath(path))
  const readdir = storeOptions.readdir ?? ((path: string) => fs.readdir(path))
  // key -> the exact on-disk spelling that is written back to the file
  const approved = new Map<string, string>()
  // @compat approved-roots-folded-spelling
  // Entries of a folded file (without the spelling marker) that could not be resolved yet, for
  // example an offline share. They approve nothing until they resolve, and are retried on a miss.
  const pendingFolded = new Set<string>()
  let loadPromise: Promise<void> | null = null
  let lastReadIdentity: string | null = null
  let pendingIo = Promise.resolve()
  // @compat approved-roots-folded-spelling
  let readFoldedFile = false

  const keyOf = (pathValue: string): string =>
    toComparisonKey(api, platform, api.resolve(pathValue))

  const canonicalOf = async (pathValue: string): Promise<{ key: string; spelling: string }> => {
    const spelling = await toCanonicalPathEvenIfMissing(api, realpath, pathValue)
    return { key: keyOf(spelling), spelling }
  }

  // @compat approved-roots-folded-spelling
  // The old win32 build lowercased every stored entry, which destroyed which of two siblings that
  // differ only in case was approved. Such an entry is dropped: the person approves it once more.
  const hasCaseSibling = async (resolved: string): Promise<boolean> => {
    const { root } = api.parse(resolved)
    let directory = root
    for (const segment of resolved.slice(root.length).split(api.sep)) {
      if (segment.length === 0) {
        continue
      }
      const lowered = segment.toLowerCase()
      if (segment === lowered) {
        const names = await readdir(directory)
        if (names.filter(name => name.toLowerCase() === lowered).length > 1) {
          return true
        }
      }
      directory = api.join(directory, segment)
    }
    return false
  }

  // @compat approved-roots-folded-spelling
  const resolveFoldedEntry = async (entry: string): Promise<FoldedResolution> => {
    try {
      const path = await realpath(api.resolve(entry))
      return (await hasCaseSibling(path)) ? { state: 'ambiguous' } : { state: 'resolved', path }
    } catch {
      return { state: 'pending' }
    }
  }

  // @compat approved-roots-folded-spelling
  const adoptFoldedEntry = async (entry: string): Promise<void> => {
    const resolution = await resolveFoldedEntry(entry)
    if (resolution.state === 'pending') {
      pendingFolded.add(entry)
      return
    }
    pendingFolded.delete(entry)
    if (resolution.state === 'resolved') {
      approved.set(keyOf(resolution.path), resolution.path)
    }
  }

  // The reachable Worker owns writes, including overlapping approval requests.
  // Serialize this store's read/merge/replace operations across async gaps.
  const enqueueIo = (operation: () => Promise<void>): Promise<void> => {
    const next = pendingIo.then(operation)
    pendingIo = next.catch(() => undefined)
    return next
  }

  const writeCurrent = async (): Promise<string | null> =>
    await writeSnapshot(storePath, [...approved.values()], [...pendingFolded])

  const mergeSnapshot = async (): Promise<void> => {
    const snapshot = await readSnapshot(storePath)
    // @compat approved-roots-folded-spelling
    readFoldedFile = false
    if (!snapshot) {
      return
    }
    // @compat approved-roots-folded-spelling
    if (platform === 'win32' && !snapshot.exact) {
      readFoldedFile = true
      await Promise.all(snapshot.roots.map(adoptFoldedEntry))
      return
    }
    const canonical = await Promise.all(snapshot.roots.map(root => canonicalOf(root)))
    canonical.forEach(({ key, spelling }) => approved.set(key, spelling))
    // @compat approved-roots-folded-spelling
    // Only the entries listed as pending get the pre-change treatment; `roots` is never dropped.
    if (platform === 'win32' && snapshot.pending.length > 0) {
      readFoldedFile = true
      await Promise.all(snapshot.pending.map(adoptFoldedEntry))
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
      // @compat approved-roots-folded-spelling
      if (readFoldedFile) {
        // Write the exact spellings back with the marker, so the migration happens once.
        lastReadIdentity = (await writeCurrent()) ?? identity
      }
    })

  // @compat approved-roots-folded-spelling
  const retryPendingFolded = (): Promise<void> =>
    pendingFolded.size === 0
      ? Promise.resolve()
      : enqueueIo(async () => {
          const before = pendingFolded.size
          await Promise.all([...pendingFolded].map(adoptFoldedEntry))
          if (pendingFolded.size < before) {
            lastReadIdentity = (await writeCurrent()) ?? lastReadIdentity
          }
        })

  const loadOnce = async (): Promise<void> => {
    if (loadPromise) {
      return await loadPromise
    }

    loadPromise = refreshIfChanged()

    return await loadPromise
  }

  const persist = async (): Promise<boolean> => {
    await mergeSnapshot()
    lastReadIdentity = await writeCurrent()
    return lastReadIdentity !== null
  }

  const contains = (targetKey: string): boolean => {
    for (const rootKey of approved.keys()) {
      if (isKeyWithin(api, rootKey, targetKey)) {
        return true
      }
    }
    return false
  }

  const register = async (
    rootPath: string,
    options: { persist?: boolean; strict?: boolean },
  ): Promise<void> => {
    const trimmed = rootPath.trim()
    if (trimmed.length === 0) {
      return
    }

    await loadOnce()

    const { key, spelling } = await canonicalOf(trimmed)
    if (options.persist === false) {
      approved.set(key, spelling)
      return
    }

    await enqueueIo(async () => {
      if (approved.has(key)) {
        return
      }
      approved.set(key, spelling)
      if (!(await persist()) && options.strict) {
        throw new Error('The approved workspace file could not be written.')
      }
    })
  }

  return {
    registerRoot: async (rootPath, options) => register(rootPath, { persist: options?.persist }),
    registerRootOrThrow: async rootPath => register(rootPath, { strict: true }),
    registerRoots: async rootPaths => {
      const trimmed = [...new Set(rootPaths.map(rootPath => rootPath.trim()))].filter(
        rootPath => rootPath.length > 0,
      )
      if (trimmed.length === 0) {
        return
      }

      await loadOnce()

      const canonical = new Map<string, string>()
      for (const entry of await Promise.all(trimmed.map(root => canonicalOf(root)))) {
        canonical.set(entry.key, entry.spelling)
      }
      // Shortest first, so a root inside another new root is covered by it. Each check walks the
      // path's ancestors against the set: no pairwise comparison between roots.
      const ordered = [...canonical].sort(([left], [right]) => left.length - right.length)
      await enqueueIo(async () => {
        let added = false
        for (const [key, spelling] of ordered) {
          if (isApprovedOrCovered(api, approved, key)) {
            continue
          }
          approved.set(key, spelling)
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

      const resolvedTarget = keyOf(trimmed)
      if (contains(resolvedTarget)) {
        return true
      }

      await refreshIfChanged()
      if (contains(resolvedTarget)) {
        return true
      }

      // @compat approved-roots-folded-spelling
      await retryPendingFolded()
      // @compat approved-roots-folded-spelling
      if (contains(resolvedTarget)) {
        return true
      }

      const canonicalTarget = (await canonicalOf(trimmed)).key
      return canonicalTarget !== resolvedTarget && contains(canonicalTarget)
    },
  }
}
