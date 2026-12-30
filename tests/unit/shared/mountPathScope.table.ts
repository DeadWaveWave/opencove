/**
 * One table for every "is this path inside that root" decision (#892, #894). The module spec, the
 * Main fence spec and the resolver spec all iterate it, so a row added here covers all three.
 *
 * `exact`: inside, segment for segment. `case_insensitive`: inside only when a Windows volume's
 * letter case is folded (the resolver rebases it, the fence refuses it). `outside`: never inside.
 */
export type MountPathScopeExpectation = 'exact' | 'case_insensitive' | 'outside'

export interface MountPathScopeRow {
  name: string
  root: string
  path: string
  expected: MountPathScopeExpectation
  /** The root's spelling plus the path's tail, for `case_insensitive` rows. */
  rebased?: string
}

export const MOUNT_PATH_SCOPE_ROWS: readonly MountPathScopeRow[] = [
  // Plain containment.
  { name: 'posix child', root: '/repo', path: '/repo/docs', expected: 'exact' },
  { name: 'posix equal', root: '/repo', path: '/repo', expected: 'exact' },
  { name: 'posix trailing slash', root: '/repo/', path: '/repo', expected: 'exact' },
  { name: 'posix sibling prefix', root: '/repo', path: '/repository', expected: 'outside' },
  { name: 'filesystem root accepts a posix path', root: '/', path: '/anything', expected: 'exact' },
  {
    name: 'uri root accepts a uri child',
    root: 'file:///',
    path: 'file:///repo/docs',
    expected: 'exact',
  },
  { name: 'drive-looking posix segment', root: '/c:/x', path: '/c:/x/y', expected: 'exact' },
  // The posix alias.
  { name: 'private alias', root: '/var/x', path: '/private/var/x/sub', expected: 'exact' },
  {
    name: 'posix case is exact',
    root: '/Users/Me/Repo',
    path: '/users/me/repo/x',
    expected: 'outside',
  },
  // Dot segments and encodings.
  {
    name: 'dot-dot leaves a drive root',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\..\\Other',
    expected: 'outside',
  },
  { name: 'dot-dot staying inside', root: '/repo', path: '/repo/a/../b', expected: 'exact' },
  { name: 'dot-dot above the root', root: '/repo', path: '/repo/../../etc', expected: 'outside' },
  {
    name: 'encoded dot-dot',
    root: 'file:///repo',
    path: 'file:///repo/%2e%2e/private',
    expected: 'outside',
  },
  {
    name: 'encoded slash',
    root: 'file:///repo',
    path: 'file:///repo/%2e%2e%2fprivate',
    expected: 'outside',
  },
  { name: 'malformed escape', root: 'file:///repo', path: 'file:///repo/%GG', expected: 'outside' },
  // Windows drives: only the drive letter folds in the fence.
  { name: 'drive letter case', root: 'C:\\Repo', path: 'c:\\Repo\\sub', expected: 'exact' },
  { name: 'drive root, drive letter case', root: 'C:\\', path: 'c:\\x', expected: 'exact' },
  {
    name: 'drive uri, drive letter case',
    root: 'file:///C:/Repo',
    path: 'file:///c:/Repo/sub',
    expected: 'exact',
  },
  { name: 'slashes are alike', root: 'C:\\Repo', path: 'C:/Repo/sub', expected: 'exact' },
  { name: 'drive sibling prefix', root: 'C:\\Repo', path: 'C:\\Repo2', expected: 'outside' },
  { name: 'other drive', root: 'C:\\Repo', path: 'D:\\Repo\\x', expected: 'outside' },
  {
    name: 'folder name case',
    root: 'C:\\Repo',
    path: 'C:\\repo\\sub',
    expected: 'case_insensitive',
    rebased: 'C:\\Repo\\sub',
  },
  {
    name: 'folder name case, uri target',
    root: 'C:\\Repo',
    path: 'file:///C:/repo/x',
    expected: 'case_insensitive',
    rebased: 'C:\\Repo\\x',
  },
  // #894 security row: with C:\work case-sensitive, C:\work\repo is a different directory from
  // C:\work\Repo. The fence must refuse it; the resolver may only rewrite it onto the root.
  {
    name: 'case-sensitive directory escape',
    root: 'C:\\work\\Repo',
    path: 'C:\\work\\repo\\secret.txt',
    expected: 'case_insensitive',
    rebased: 'C:\\work\\Repo\\secret.txt',
  },
  // UNC.
  {
    name: 'unc folds share and folder case',
    root: '//srv/Share/a',
    path: '//SRV/share/a/b',
    expected: 'case_insensitive',
    rebased: '//srv/Share/a/b',
  },
  { name: 'unc host case', root: '//srv/Share/a', path: '//SRV/Share/a/b', expected: 'exact' },
  {
    name: 'unc other host',
    root: 'file://server/share',
    path: 'file://other/share/docs',
    expected: 'outside',
  },
  {
    name: 'unc other host, paths',
    root: '//srv/share',
    path: '//other/share/x',
    expected: 'outside',
  },
  {
    name: 'wsl$ is exact',
    root: '//wsl$/Ubuntu/home/a',
    path: '//WSL$/ubuntu/home/a/x',
    expected: 'outside',
  },
  {
    name: 'wsl$ host case only',
    root: '//wsl$/Ubuntu/home/a',
    path: '//WSL$/Ubuntu/home/a/x',
    expected: 'exact',
  },
  {
    name: 'wsl.localhost is exact',
    root: '//wsl.localhost/Ubuntu/home',
    path: '//wsl.localhost/ubuntu/home/x',
    expected: 'outside',
  },
  // Shapes never mix, on any host.
  { name: 'posix root, drive path', root: '/repo', path: 'C:\\repo', expected: 'outside' },
  { name: 'drive root, posix path', root: 'C:\\repo', path: '/repo', expected: 'outside' },
  { name: 'slash root, drive path', root: '/', path: 'C:\\x', expected: 'outside' },
  // L8: shapes the parser does not model fail closed, on both sides.
  {
    name: 'long-path prefix target',
    root: 'C:\\Repo',
    path: '\\\\?\\C:\\Repo\\x',
    expected: 'outside',
  },
  {
    name: 'long-path prefix root',
    root: '\\\\?\\C:\\Repo',
    path: '\\\\?\\C:\\Repo\\x',
    expected: 'outside',
  },
  {
    name: 'long-path prefix, slashes',
    root: 'C:\\Repo',
    path: '//?/C:/Repo/x',
    expected: 'outside',
  },
  { name: 'device prefix', root: 'C:\\Repo', path: '\\\\.\\C:\\Repo\\x', expected: 'outside' },
  { name: 'relative target', root: 'C:\\Repo', path: 'Repo\\x', expected: 'outside' },
  { name: 'relative posix target', root: '/repo', path: 'repo/x', expected: 'outside' },
  { name: 'dot-relative target', root: '/repo', path: './x', expected: 'outside' },
  { name: 'relative root', root: 'repo', path: 'repo/x', expected: 'outside' },
  { name: 'drive-relative target', root: 'C:\\Repo', path: 'C:Repo\\x', expected: 'outside' },
  { name: 'drive-relative root', root: 'C:Repo', path: 'C:Repo\\x', expected: 'outside' },
  { name: 'empty target', root: '/repo', path: '', expected: 'outside' },
  { name: 'blank target', root: '/repo', path: '   ', expected: 'outside' },
  { name: 'empty root', root: '', path: '/repo', expected: 'outside' },
  { name: 'both empty', root: '', path: '', expected: 'outside' },
  {
    name: 'https target',
    root: 'file:///repo',
    path: 'https://example.test/repo/x',
    expected: 'outside',
  },
  { name: 'ftp target', root: '/repo', path: 'ftp://host/repo/x', expected: 'outside' },
  {
    name: 'https root',
    root: 'https://example.test/repo',
    path: 'https://example.test/repo/x',
    expected: 'outside',
  },
  // Win32 strips a trailing dot, which a lexical fence must not guess at.
  { name: 'trailing-dot segment', root: 'C:\\Repo', path: 'C:\\Repo.\\x', expected: 'outside' },
  // B5: Win32 also strips a trailing dot or space from a middle segment before it reads `..`, so a
  // drive or UNC path with such a segment is unparseable. POSIX names like these are legal.
  {
    name: 'win32 dot-dot-space segment',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\.. \\x',
    expected: 'outside',
  },
  {
    name: 'win32 dot-dot-space segment, uri',
    root: 'file:///C:/Repo',
    path: 'file:///C:/Repo/..%20/x',
    expected: 'outside',
  },
  {
    name: 'win32 all-dots segment',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\...\\x',
    expected: 'outside',
  },
  {
    name: 'win32 trailing-dot middle segment',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\x.\\y',
    expected: 'outside',
  },
  {
    name: 'win32 trailing-space segment',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\x \\y',
    expected: 'outside',
  },
  {
    name: 'unc trailing-dot segment',
    root: '//srv/share',
    path: '//srv/share/x./y',
    expected: 'outside',
  },
  {
    name: 'posix trailing-dot segment stays legal',
    root: '/srv/a',
    path: '/srv/a/x./y',
    expected: 'exact',
  },
  {
    name: 'posix all-dots segment stays legal',
    root: '/srv/a',
    path: '/srv/a/.../y',
    expected: 'exact',
  },
  // T8: shapes the parser does not model, and spellings it folds.
  {
    name: 'device root, same device target',
    root: '\\\\.\\C:\\Repo',
    path: '\\\\.\\C:\\Repo\\x',
    expected: 'outside',
  },
  {
    name: 'long-path unc root and target',
    root: '\\\\?\\UNC\\server\\share',
    path: '\\\\?\\UNC\\server\\share\\x',
    expected: 'outside',
  },
  { name: 'bare drive root', root: 'C:', path: 'C:\\x', expected: 'outside' },
  {
    name: 'localhost host is the local filesystem',
    root: 'file:///repo',
    path: 'file://localhost/repo/x',
    expected: 'exact',
  },
  {
    name: 'localhost host, other case',
    root: 'file://LocalHost/repo',
    path: 'file:///repo/x',
    expected: 'exact',
  },
  { name: 'nul in a posix path', root: '/repo', path: '/repo/x\u0000', expected: 'outside' },
  {
    name: 'nul in a drive path',
    root: 'C:\\Repo',
    path: 'C:\\Repo\\x\u0000y',
    expected: 'outside',
  },
  {
    name: 'uri with a query',
    root: 'file:///repo',
    path: 'file:///repo/x?y=1',
    expected: 'outside',
  },
  {
    name: 'uri with a hash',
    root: 'file:///repo',
    path: 'file:///repo/x#top',
    expected: 'outside',
  },
  { name: 'private alias of tmp', root: '/tmp', path: '/private/tmp/x', expected: 'exact' },
  { name: 'private alias of etc', root: '/etc', path: '/private/etc/x', expected: 'exact' },
  {
    name: 'private is only an alias of var, tmp, etc',
    root: '/home',
    path: '/private/home/x',
    expected: 'outside',
  },
  {
    name: 'unc host case in uris',
    root: 'file://srv/share',
    path: 'file://SRV/share/x',
    expected: 'exact',
  },
  {
    name: 'dot-dot before the drive folder leaves the root',
    root: 'C:\\Repo',
    path: 'C:\\..\\Repo\\x',
    expected: 'outside',
  },
]

export interface MountRootAliasRow {
  name: string
  rootPath: string
  canonicalRootPath: string | null
  path: string
  /** The path in the root's own spelling, or `null` when the alias must not help. */
  spelled: string | null
}

/**
 * The same decision for a root that has a second spelling, its real path (#995). The module spec and
 * the fence spec iterate it. No row's `path` is inside `rootPath` as written.
 */
export const MOUNT_ROOT_ALIAS_ROWS: readonly MountRootAliasRow[] = [
  {
    name: 'a file below the real root',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/docs/a.md',
    spelled: '/home/me/project/docs/a.md',
  },
  {
    name: 'the real root itself',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/',
    spelled: '/home/me/project',
  },
  {
    name: 'a trailing separator on the root',
    rootPath: '/home/me/project/',
    canonicalRootPath: '/data/me/project/',
    path: '/data/me/project/a.md',
    spelled: '/home/me/project/a.md',
  },
  {
    name: 'a name with characters a URI escapes',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/100% a#b?.md',
    spelled: '/home/me/project/100% a#b?.md',
  },
  {
    name: 'dot segments that stay inside',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/docs/../a.md',
    spelled: '/home/me/project/a.md',
  },
  {
    name: 'dot segments that leave the real root',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/../secret.md',
    spelled: null,
  },
  {
    name: 'a sibling of the real root with the same prefix',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project2/a.md',
    spelled: null,
  },
  {
    name: 'the parent of the real root',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me',
    spelled: null,
  },
  {
    name: 'another case of the real root',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/Project/a.md',
    spelled: null,
  },
  {
    name: 'a file name with a backslash',
    rootPath: '/home/me/project',
    canonicalRootPath: '/data/me/project',
    path: '/data/me/project/a\\b.md',
    spelled: null,
  },
  {
    name: 'no known real path',
    rootPath: '/home/me/project',
    canonicalRootPath: null,
    path: '/data/me/project/a.md',
    spelled: null,
  },
  {
    name: 'a real path that is the filesystem root',
    rootPath: '/home/me/disk',
    canonicalRootPath: '/',
    path: '/etc/hosts',
    spelled: null,
  },
  {
    name: 'a real path that is relative',
    rootPath: '/home/me/project',
    canonicalRootPath: 'data/me/project',
    path: '/data/me/project/a.md',
    spelled: null,
  },
  {
    name: 'a drive root',
    rootPath: 'C:\\work\\disk',
    canonicalRootPath: 'D:\\',
    path: 'D:\\other\\a.md',
    spelled: null,
  },
  {
    name: 'a share root',
    rootPath: 'Z:\\',
    canonicalRootPath: '\\\\server\\share',
    path: '\\\\server\\share\\a.md',
    spelled: null,
  },
  {
    name: 'a junction on Windows',
    rootPath: 'C:\\Users\\me\\project',
    canonicalRootPath: 'D:\\data\\project',
    path: 'd:/data/project/docs/a.md',
    spelled: 'C:\\Users\\me\\project\\docs\\a.md',
  },
  {
    name: 'another case of a junction',
    rootPath: 'C:\\Users\\me\\project',
    canonicalRootPath: 'D:\\data\\project',
    path: 'D:\\Data\\project\\a.md',
    spelled: null,
  },
  {
    name: 'a mapped folder of a share',
    rootPath: 'Z:\\project',
    canonicalRootPath: '\\\\server\\share\\project',
    path: '\\\\SERVER\\share\\project\\a.md',
    spelled: 'Z:\\project\\a.md',
  },
]
