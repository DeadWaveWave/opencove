/**
 * The one rule for "is this path inside that mount root". Pure and host-independent: it runs in the
 * renderer, Main and the Worker, and it never asks which operating system it runs on. The root's
 * shape decides: a drive letter or a non-WSL UNC host is a Windows volume, anything else is POSIX.
 *
 * - The fence accepts only `exact`: path segments compare byte for byte on every host. Only the
 *   drive letter and the UNC host fold, because neither is a directory a sibling can differ in.
 * - The resolver also accepts `case_insensitive` (Windows shapes, a segment differs only in case),
 *   but only to rebase the directory onto the root's own spelling (`rebaseOntoRoot`). The folded
 *   match grants nothing: a case-sensitive parent can hold `Repo` and `repo` side by side.
 * - A root that is a symlink has a second spelling, its real path. That path is an alias: it rewrites
 *   a path onto the root's own spelling (`rebaseAliasOntoRoot`), and the rewritten path is what gets
 *   compared, stored and forwarded. The alias grants nothing, and only the root has one: a symlink
 *   inside the root is never resolved here.
 * - Shapes this parser does not model (device and long-path prefixes, relative and drive-relative
 *   paths, empty input, non-`file` URIs, malformed escapes, and Windows segments that Win32 would
 *   rewrite: a trailing dot or space, all dots) do not parse, so they are `outside`.
 */

export type ScopePathKind = 'drive' | 'unc' | 'posix'

export interface ScopePath {
  kind: ScopePathKind
  /** Uppercase drive letter for `drive`, lowercase host for `unc`, empty for `posix`. */
  anchor: string
  segments: string[]
  /** Windows volumes fold segment case for the resolver; WSL hosts front a case-sensitive ext4. */
  foldsCase: boolean
}

export type PathWithinRoot = 'exact' | 'case_insensitive' | 'outside'

const WSL_HOSTS = new Set(['wsl$', 'wsl.localhost'])
const PRIVATE_ALIASES = new Set(['var', 'tmp', 'etc'])

function hasControlCharacter(value: string): boolean {
  return [...value].some(character => character.charCodeAt(0) < 32)
}

function resolveDotSegments(rawSegments: string[]): string[] | null {
  const segments: string[] = []
  for (const segment of rawSegments) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (segments.length === 0) {
        return null
      }
      segments.pop()
      continue
    }
    segments.push(segment)
  }
  return segments
}

/**
 * Win32 drops a trailing dot or space from every segment before it reads `..`, so `Repo\.. \x` can
 * leave `Repo` and `Repo\x.\y` is `Repo\x\y`. No such name can be created through Win32, so no real
 * path is lost; a lexical "inside" that Win32 might read as a parent is never accepted.
 */
function hasWin32StrippedSegment(rawSegments: string[]): boolean {
  return rawSegments.some(
    segment =>
      segment !== '.' &&
      segment !== '..' &&
      (/[. ]$/.test(segment) || (segment.length > 0 && /^\.+$/.test(segment))),
  )
}

function build(kind: ScopePathKind, anchor: string, rawSegments: string[]): ScopePath | null {
  if (kind !== 'posix' && hasWin32StrippedSegment(rawSegments)) {
    return null
  }
  const segments = resolveDotSegments(rawSegments)
  if (!segments) {
    return null
  }
  if (kind === 'posix') {
    // The macOS alias of the system folders: /private/var/x is /var/x.
    if (segments[0] === 'private' && PRIVATE_ALIASES.has(segments[1] ?? '')) {
      segments.shift()
    }
    return { kind, anchor: '', segments, foldsCase: false }
  }
  if (kind === 'unc') {
    return { kind, anchor, segments, foldsCase: !WSL_HOSTS.has(anchor) }
  }
  return { kind, anchor, segments, foldsCase: true }
}

function parseFileUri(value: string): ScopePath | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'file:' || url.search || url.hash) {
    return null
  }
  let rawSegments: string[]
  try {
    rawSegments = url.pathname.split('/').map(decodeURIComponent)
  } catch {
    return null
  }
  if (rawSegments.some(segment => /[/\\]/.test(segment) || hasControlCharacter(segment))) {
    return null
  }
  // The URL parser already reads `localhost` as no host and lowercases any other host.
  if (url.hostname !== '') {
    return build('unc', url.hostname, rawSegments)
  }
  const drive = /^([a-zA-Z]):$/.exec(rawSegments[1] ?? '')
  return drive
    ? build('drive', drive[1].toUpperCase(), rawSegments.slice(2))
    : build('posix', '', rawSegments)
}

/** A filesystem path or a `file:` URI. `null` when it is not an absolute path this module models. */
export function parseScopePath(input: string): ScopePath | null {
  if (typeof input !== 'string') {
    return null
  }
  const value = input.trim()
  if (value.length === 0 || hasControlCharacter(value)) {
    return null
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]+):/.exec(value)
  if (scheme) {
    return scheme[1].toLowerCase() === 'file' ? parseFileUri(value) : null
  }

  const path = value.replace(/\\/g, '/')
  // \\?\C:\x and \\.\x name a device namespace the lexical rule must not guess at.
  if (/^\/\/[?.](\/|$)/.test(path)) {
    return null
  }
  const drive = /^([a-zA-Z]):(\/|$)/.exec(path)
  if (drive) {
    // `C:` alone is the current directory of the drive, which is not an absolute path.
    return path.length === 2
      ? null
      : build('drive', drive[1].toUpperCase(), path.slice(3).split('/'))
  }
  if (/^[a-zA-Z]:/.test(path)) {
    return null
  }
  if (path.startsWith('//') && !path.startsWith('///')) {
    const [host, ...rest] = path.slice(2).split('/')
    return host ? build('unc', host.toLowerCase(), rest) : null
  }
  if (path.startsWith('/')) {
    return build('posix', '', path.split('/'))
  }
  return null
}

function sameAnchor(root: ScopePath, target: ScopePath): boolean {
  return root.kind === target.kind && root.anchor === target.anchor
}

export function classifyParsedPathWithinRoot(root: ScopePath, target: ScopePath): PathWithinRoot {
  if (!sameAnchor(root, target) || root.segments.length > target.segments.length) {
    return 'outside'
  }
  const head = target.segments.slice(0, root.segments.length)
  if (root.segments.every((segment, index) => segment === head[index])) {
    return 'exact'
  }
  return root.foldsCase &&
    root.segments.every((segment, index) => segment.toLowerCase() === head[index].toLowerCase())
    ? 'case_insensitive'
    : 'outside'
}

export function classifyPathWithinRoot(root: string, target: string): PathWithinRoot {
  const parsedRoot = parseScopePath(root)
  const parsedTarget = parseScopePath(target)
  return parsedRoot && parsedTarget
    ? classifyParsedPathWithinRoot(parsedRoot, parsedTarget)
    : 'outside'
}

/** Inside the root, or equal to it, with a Windows volume's letter case folded. */
export function isPathWithinRoot(root: string, target: string): boolean {
  return classifyPathWithinRoot(root, target) !== 'outside'
}

/**
 * An identity string for a directory: equal keys mean the same directory under this rule (a Windows
 * volume's letter case folded, trailing separators and dot segments gone). A path that does not
 * parse keys on its trimmed spelling, so two identical relative strings still match one another.
 */
export function scopePathKey(path: string): string {
  const parsed = parseScopePath(path)
  if (!parsed) {
    const raw = typeof path === 'string' ? path.trim().replace(/\\/g, '/').replace(/\/+$/, '') : ''
    return raw.length > 0 ? `?${raw}` : ''
  }
  const segments = parsed.foldsCase
    ? parsed.segments.map(segment => segment.toLowerCase())
    : parsed.segments
  return `${parsed.kind}|${parsed.anchor}|${segments.join('/')}`
}

/** The same directory, with a Windows volume's letter case folded. */
export function isSameScopePath(left: string, right: string): boolean {
  const key = scopePathKey(left)
  return key.length > 0 && key === scopePathKey(right)
}

/** The root's own bytes, then the segments: the result is inside the root by construction. */
function joinOntoRoot(root: ScopePath, rootPath: string, tail: string[]): string {
  const spelling = rootPath.trim()
  if (tail.length === 0) {
    return spelling
  }
  const separator = root.kind !== 'posix' && spelling.includes('\\') ? '\\' : '/'
  return `${spelling.replace(/[\\/]+$/, '')}${separator}${tail.join(separator)}`
}

function isUri(value: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]+:\/\//.test(value.trim())
}

/**
 * The target written onto the root's own spelling: the root as the mount spells it, then the target's
 * remaining segments. The result starts with the root's bytes, so it passes the fence by
 * construction and can never point outside the root. `null` when the target is not inside the root,
 * or when the root is a URI (only filesystem-path roots keep a spelling to return to).
 */
export function rebaseOntoRoot(root: string, target: string): string | null {
  const parsedRoot = parseScopePath(root)
  const parsedTarget = parseScopePath(target)
  if (
    !parsedRoot ||
    !parsedTarget ||
    isUri(root) ||
    classifyParsedPathWithinRoot(parsedRoot, parsedTarget) === 'outside'
  ) {
    return null
  }
  return joinOntoRoot(parsedRoot, root, parsedTarget.segments.slice(parsedRoot.segments.length))
}

/** A mount root in the mount's own spelling, and its real path when that is another one. */
export interface MountRootSpelling {
  rootPath: string
  canonicalRootPath?: string | null
}

/** `/`, `C:\` or `\\host\share`: everything on the volume would be "inside" it. */
function isVolumeRoot(path: ScopePath): boolean {
  return path.segments.length <= (path.kind === 'unc' ? 1 : 0)
}

/** A POSIX name may hold a backslash, which this parser reads as a separator: not rewritten. */
function hasAmbiguousSeparator(path: ScopePath, spelling: string): boolean {
  return path.kind === 'posix' && spelling.includes('\\')
}

/**
 * The real path of a root as an alias worth keeping, or `null`: it says nothing new when it is the
 * root's own spelling, and a volume root is refused because it would rewrite paths that have nothing
 * to do with the mount. The value comes from another Worker or from a file, so nothing is assumed.
 */
export function normalizeRootAlias(rootPath: string, canonicalPath: unknown): string | null {
  if (typeof canonicalPath !== 'string' || isUri(canonicalPath) || isUri(rootPath)) {
    return null
  }
  const root = parseScopePath(rootPath)
  const alias = parseScopePath(canonicalPath)
  if (
    !root ||
    !alias ||
    isVolumeRoot(alias) ||
    hasAmbiguousSeparator(root, rootPath) ||
    hasAmbiguousSeparator(alias, canonicalPath)
  ) {
    return null
  }
  const isRoot =
    root.segments.length === alias.segments.length &&
    classifyParsedPathWithinRoot(root, alias) === 'exact'
  return isRoot ? null : canonicalPath.trim()
}

/**
 * A path or URI that names the root by its real path, written onto the root's own spelling. Segments
 * compare exactly, as in the fence. `null` when the target is not inside the real path or the mount
 * has no usable alias.
 */
export function rebaseAliasOntoRoot(mount: MountRootSpelling, target: string): string | null {
  const alias = parseScopePath(normalizeRootAlias(mount.rootPath, mount.canonicalRootPath) ?? '')
  const root = parseScopePath(mount.rootPath)
  const parsedTarget = parseScopePath(target)
  if (
    !alias ||
    !root ||
    !parsedTarget ||
    hasAmbiguousSeparator(parsedTarget, target) ||
    classifyParsedPathWithinRoot(alias, parsedTarget) !== 'exact'
  ) {
    return null
  }
  return joinOntoRoot(root, mount.rootPath, parsedTarget.segments.slice(alias.segments.length))
}

/**
 * A directory as the mount spells it, for the resolvers (never for the fence, which folds no case):
 * the caller's string when it is inside the root as written, the root's spelling and the rest when
 * it is inside by letter case or by the real path, `null` when it is outside.
 */
export function spellWithinMount(mount: MountRootSpelling, directory: string): string | null {
  const within = classifyPathWithinRoot(mount.rootPath, directory)
  return within === 'exact'
    ? directory
    : within === 'case_insensitive'
      ? rebaseOntoRoot(mount.rootPath, directory)
      : rebaseAliasOntoRoot(mount, directory)
}
