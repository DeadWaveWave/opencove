import { afterEach, describe, expect, it } from 'vitest'
import { scanCompatSource } from '../../../scripts/lib/compatMarkers.mjs'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { commitAll, git, publishToOrigin, removeFixtureDirectories } from './ratchetRepoFixture'
import {
  createGitRepository,
  removeTemporaryRepositories,
  runGit,
  runScript,
  writeRepositoryFile,
} from './repoFixture'

afterEach(() => {
  removeTemporaryRepositories()
  removeFixtureDirectories()
})

// Built at runtime so this file does not trip the naming check itself.
const c = 'cove'
const STORAGE_PREFIX = `${c}:m0:`

const REGISTRY = 'src/shared/compat/compatRegistry.json'
const SCRIPT = 'check-compat-expiry.mjs'

type Entry = Record<string, unknown>

const entry = (overrides: Entry = {}): Entry => ({
  kind: 'wire',
  expires: { until: '0.7.0' },
  reason: 'Keeps the old wire shape for older callers.',
  lastProducer: 'v0.4.0',
  decidedIn: '#642',
  ...overrides,
})

interface FixtureOptions {
  version?: string
  floor?: string
  reviewBy?: string
  entries?: Record<string, Entry>
  files?: Record<string, string>
  baseline?: unknown
}

// What the next minor release needs, so the fixture also passes with `--at` that release.
const oldestPeerAfter = (version: string) => `0.${Number(version.split('.')[1]) - 1}.0`

// A repository whose registry has one valid entry `old-wire` that one marker uses.
function createFixture(options: FixtureOptions = {}): string {
  const root = createGitRepository()
  writeRepositoryFile(
    root,
    'package.json',
    JSON.stringify({ name: 'fixture', version: options.version ?? '0.5.0' }),
  )
  writeRepositoryFile(
    root,
    REGISTRY,
    JSON.stringify({
      upgradeSupport: {
        floor: options.floor ?? '0.1.0',
        reviewBy: options.reviewBy ?? '0.7.0',
        decidedIn: '#642',
      },
      peerSupport: { oldest: oldestPeerAfter(options.version ?? '0.5.0'), decidedIn: '#642' },
      entries: options.entries ?? { 'old-wire': entry() },
    }),
  )
  const files = options.files ?? {
    'src/feature.ts': '// @compat old-wire\nexport const oldShape = 1\n',
  }
  for (const [path, content] of Object.entries(files)) {
    writeRepositoryFile(root, path, content)
  }
  if (options.baseline !== undefined) {
    writeRepositoryFile(root, 'scripts/compat-ratchet.json', JSON.stringify(options.baseline))
  }
  return root
}

const run = (root: string, ...args: string[]) => runScript(SCRIPT, root, args)

describe('compat expiry check: registry rules', () => {
  it('accepts a marked entry that has not expired and reports what it scanned', () => {
    const result = run(createFixture())
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('scanned 1 files at version 0.5.0, 1 entries')
  })

  it('checks active sources when a tracked source was deleted before staging', () => {
    const root = createFixture()
    writeRepositoryFile(root, 'src/removed.ts', 'export const removed = 1\n')
    runGit(['add', 'src/removed.ts'], root)
    rmSync(join(root, 'src/removed.ts'))
    const result = run(root)
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('scanned 1 files at version 0.5.0, 1 entries')
  })

  it('does not count deleted sources toward the nonempty scan guard', () => {
    const root = createFixture({ entries: {}, files: { 'src/removed.ts': 'export const x = 1\n' } })
    runGit(['add', 'src/removed.ts'], root)
    rmSync(join(root, 'src/removed.ts'))
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('scanned 0 files: this is not a pass')
  })

  it('(a) fails once package.json reaches `until`, naming the entry', () => {
    const result = run(createFixture({ version: '0.7.0' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('[expired] (old-wire)')
    expect(result.stderr).toContain('expires at 0.7.0 and the version is 0.7.0')
  })

  it('(a) evaluates a future version with --at and leaves the current verdict alone', () => {
    const root = createFixture()
    expect(run(root, '--at', '0.6.0').status).toBe(0)
    const result = run(root, '--at', '0.7.0')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('(old-wire)')
    expect(run(root).status).toBe(0)
  })

  it('(a) expires `dataBefore` entries only when the floor reaches them', () => {
    const entries = {
      'old-data': entry({
        kind: 'user-data',
        expires: { dataBefore: '0.3.0' },
        lastProducer: 'v0.2.0',
      }),
    }
    const files = { 'src/migrate.ts': '// @compat-file old-data\nexport const migrate = 1\n' }
    expect(run(createFixture({ entries, files, version: '0.9.0', reviewBy: '1.0.0' })).status).toBe(
      0,
    )
    const result = run(createFixture({ entries, files, floor: '0.3.0' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('[expired] (old-data)')
    expect(result.stderr).toContain('upgrade floor is 0.3.0')
  })

  it('(a) fails when the floor decision itself passed `reviewBy`', () => {
    const result = run(createFixture({ reviewBy: '0.5.0', floor: '0.1.0' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('upgradeSupport.reviewBy 0.5.0 has been reached')
  })

  it('(b) fails on a marker that names an unknown id, with file, line and id', () => {
    const root = createFixture({
      files: {
        'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
        'src/other.ts': 'export const x = 1\n// @compat missing-id\nexport const b = 2\n',
      },
    })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/other.ts:2 [unknown-id] (missing-id)')
  })

  it('(c) fails on a registry entry that no marker uses', () => {
    const root = createFixture({
      entries: { 'old-wire': entry(), 'unused-entry': entry() },
    })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`${REGISTRY} [stale-entry] (unused-entry)`)
  })

  it.each([
    ['missing reason', { reason: '' }, '`reason`'],
    ['blank reason', { reason: '   ' }, '`reason`'],
    ['missing decidedIn', { decidedIn: undefined }, '`decidedIn`'],
    ['unknown kind', { kind: 'misc' }, 'kind "misc"'],
    ['"never" expiry', { expires: { until: 'never' } }, 'must be a version'],
    ['malformed version', { expires: { until: '0.7' } }, 'must be a version'],
    ['both expiries', { expires: { until: '0.7.0', dataBefore: '0.3.0' } }, 'exactly one'],
    ['no expiry', { expires: {} }, 'exactly one'],
  ])('(d) rejects an entry with %s', (_name, overrides, message) => {
    const result = run(createFixture({ entries: { 'old-wire': entry(overrides) } }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('(old-wire)')
    expect(result.stderr).toContain(message)
  })

  it.each([
    ['a missing one', { lastProducer: undefined }, 'missing or empty `lastProducer`'],
    ['a blank one', { lastProducer: '  ' }, 'missing or empty `lastProducer`'],
    ['the current release', { lastProducer: 'v0.5.0' }, 'names the current release or a later one'],
    [
      'a nightly of the current release',
      { lastProducer: 'v0.5.0-nightly.20261113.1' },
      'names the current release or a later one',
    ],
    ['a later release', { lastProducer: 'v0.10.0' }, 'names the current release or a later one'],
    ['a version that is not a tag', { lastProducer: '0.4.0' }, 'must be a release tag'],
    ['an external tool on a wire entry', { lastProducer: 'Pi 0.80.3' }, 'must be a release tag'],
    ['no reason why it is unproven', { lastProducer: 'unproven: ' }, 'must be a release tag'],
    [
      'an OpenCove tag on a third-party entry',
      { kind: 'third-party', lastProducer: 'v0.4.0' },
      'must be an external tool',
    ],
    [
      'an external tool without a version',
      { kind: 'third-party', lastProducer: 'Pi' },
      'must be an external tool',
    ],
  ])('(d) rejects %s as the last producer', (_name, overrides, message) => {
    const result = run(createFixture({ entries: { 'old-wire': entry(overrides) } }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('(old-wire)')
    expect(result.stderr).toContain(message)
  })

  it.each([
    ['a nightly tag', { lastProducer: 'v0.4.0-nightly.20261111.1' }],
    ['an external tool version', { kind: 'third-party', lastProducer: 'Pi 0.80.3' }],
    ['a stated lack of proof', { lastProducer: 'unproven: the callers are outside scripts' }],
    [
      'a stated lack of proof for a tool',
      { kind: 'third-party', lastProducer: 'unproven: the tool publishes no changelog' },
    ],
  ])('accepts %s as the last producer', (_name, overrides) => {
    expect(run(createFixture({ entries: { 'old-wire': entry(overrides) } })).status).toBe(0)
  })

  it('judges the last producer by package.json, so --at cannot turn it into an old release', () => {
    const root = createFixture({ entries: { 'old-wire': entry({ lastProducer: 'v0.5.0' }) } })
    expect(run(root, '--at', '0.6.0').stderr).toContain('names the current release')
  })

  it('reports the last producer of what expires next and every entry without proof', () => {
    const root = createFixture({
      version: '0.6.0',
      entries: {
        'old-wire': entry(),
        'old-label': entry({ lastProducer: 'unproven: today it is still written' }),
      },
      files: {
        'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
        'src/label.ts': '// @compat old-label\nexport const b = 1\n',
      },
    })
    const { stdout } = run(root, '--report')
    expect(stdout).toContain('- old-wire (until 0.7.0, last producer v0.4.0)')
    expect(stdout).toContain(
      'Entries without a proven last producer (1):\n- old-label: today it is still written',
    )
  })

  it('(d) rejects an invalid floor', () => {
    const result = run(createFixture({ floor: 'old' }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('upgradeSupport.floor must be a version')
  })

  it('(e) requires @compat-file on every file in src/shared/featureFlags/', () => {
    const root = createFixture({
      files: {
        'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
        'src/shared/featureFlags/flags.ts': 'export const FLAG = false\n',
      },
    })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/shared/featureFlags/flags.ts:1 [feature-flag-unmarked]')

    writeRepositoryFile(
      root,
      'src/shared/featureFlags/flags.ts',
      '// @compat-file old-wire\nexport const FLAG = false\n',
    )
    expect(run(root).status).toBe(0)
  })

  it('ignores spec files, declaration files and other tests', () => {
    const root = createFixture({
      files: {
        'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
        'src/feature.spec.ts': `// @compat nope\nconst legacy = '${STORAGE_PREFIX}x'\n`,
        'tests/unit/legacy.ts': `export const legacy = '${STORAGE_PREFIX}x'\n`,
      },
    })
    expect(run(root).status).toBe(0)
  })

  it('fails when it scanned zero files', () => {
    const root = createFixture({ files: { 'README.md': 'text\n' } })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('scanned 0 files')
  })

  it('rejects a malformed --at', () => {
    const result = run(createFixture(), '--at', 'soon')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('--at needs a version')
  })
})

describe('compat expiry check: unmarked signals ratchet', () => {
  const signalFile = (body: string) => ({
    'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
    'src/signal.ts': body,
  })

  it('(f) fails on unmarked signals above the baseline and names file and rule', () => {
    const root = createFixture({ files: signalFile('export const legacyShape = 1\n') })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/signal.ts [keyword]')
    expect(result.stderr).toContain('1 unmarked keyword signal(s), baseline 0')
  })

  it.each([
    ['legacy identifier', 'export const LegacyMode = 1\n', 'keyword'],
    ['deprecated tag', '/** @deprecated use b */\nexport const a = 1\n', 'keyword'],
    ['compat word', '// kept for Compat reasons\nexport const a = 1\n', 'keyword'],
    ['compatibility word', 'export const compatibility = 1\n', 'keyword'],
    ['backwards compatibility', '// for backwards compatibility\nexport const a = 1\n', 'keyword'],
    [
      'legacy storage prefix literal',
      `export const key = '${STORAGE_PREFIX}state'\n`,
      'storage-prefix',
    ],
    ['clientFeatures read', 'export const on = ctx.clientFeatures?.flag\n', 'client-features'],
  ])('(f) counts %s as a signal', (_name, body, rule) => {
    const result = run(createFixture({ files: signalFile(body) }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`src/signal.ts [${rule}]`)
  })

  it('does not count ordinary words, imports or the opencove:m0: prefix', () => {
    const body = [
      "import { legacyThing } from './x'",
      '// a compatible, backward direction',
      "export const key = 'opencove:m0:state'",
      '',
    ].join('\n')
    expect(run(createFixture({ files: signalFile(body) })).status).toBe(0)
  })

  it('accepts signals up to the baseline', () => {
    const root = createFixture({
      files: signalFile('export const legacyA = 1\nexport const legacyB = 2\n'),
      baseline: { keyword: { 'src/signal.ts': 2 } },
    })
    expect(run(root).status).toBe(0)
  })

  it('fails when a count dropped until the baseline is regenerated', () => {
    const root = createFixture({
      files: signalFile('export const legacyA = 1\n'),
      baseline: { keyword: { 'src/signal.ts': 3 } },
    })
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('1 unmarked keyword signal(s), baseline 3')
    expect(result.stderr).toContain('--update-ratchet')

    publishToOrigin(root)
    expect(run(root, '--update-ratchet').status).toBe(0)
    expect(run(root).status).toBe(0)
  })

  it('a marker removes the signals it covers from the count', () => {
    const body = '// @compat old-wire\nexport function legacyShape() {\n  return 1\n}\n'
    expect(run(createFixture({ files: signalFile(body) })).status).toBe(0)
  })

  it('a marker does not hide signals outside the node it covers', () => {
    const body = [
      '// @compat old-wire',
      'export function legacyShape() {',
      '  return 1',
      '}',
      'export const legacyOther = 2',
      '',
    ].join('\n')
    const result = run(createFixture({ files: signalFile(body) }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('1 unmarked keyword signal(s), baseline 0')
  })

  it('a trailing "legacy" comment no longer lets a signal through', () => {
    const result = run(
      createFixture({
        files: signalFile(`export const key = '${STORAGE_PREFIX}state' // legacy\n`),
      }),
    )
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/signal.ts [storage-prefix]')
  })
})

describe('compat expiry check: --report', () => {
  it('lists entries that expire at the next minor and file-level markers without failing', () => {
    const root = createFixture({
      version: '0.6.0',
      entries: {
        'old-wire': entry(),
        'later-wire': entry({ expires: { until: '0.9.0' } }),
      },
      files: {
        'src/a.ts': '// @compat-file old-wire\nexport const a = 1\n',
        'src/b.ts': '// @compat later-wire\nexport const b = 1\n',
      },
    })
    const result = run(root, '--report')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('next minor release is 0.7.0')
    expect(result.stdout).toContain('- old-wire (until 0.7.0, last producer v0.4.0)')
    expect(result.stdout).not.toContain('later-wire (until')
    expect(result.stdout).toContain('- src/a.ts (old-wire)')
  })
})

describe('compat expiry check: scope and limits', () => {
  it('rejects an `until` more than three minor versions ahead of package.json', () => {
    const far = { 'old-wire': entry({ expires: { until: '0.9.0' } }) }
    const result = run(createFixture({ entries: far }))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('[invalid-expiry] (old-wire)')
    expect(result.stderr).toContain('latest allowed 0.8.0')

    const edge = { 'old-wire': entry({ expires: { until: '0.8.0' } }) }
    expect(run(createFixture({ entries: edge })).status).toBe(0)
  })

  it.each(['wire', 'peer-version', 'third-party', 'kill-switch'])(
    'rejects `dataBefore` on a %s entry, so it cannot dodge the horizon',
    kind => {
      const entries = {
        'old-wire': entry({
          kind,
          expires: { dataBefore: '0.3.0' },
          ...(kind === 'third-party' ? { lastProducer: 'Pi 0.80.3' } : {}),
        }),
      }
      const result = run(createFixture({ entries }))
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('[invalid-expiry] (old-wire)')
      expect(result.stderr).toContain(
        'which only `user-data` and `machine-residue` entries may use',
      )
    },
  )

  it.each(['user-data', 'machine-residue'])('allows `dataBefore` on a %s entry', kind => {
    const entries = {
      'old-wire': entry({ kind, expires: { dataBefore: '0.3.0' }, lastProducer: 'v0.2.0' }),
    }
    expect(run(createFixture({ entries })).status).toBe(0)
  })

  it.each(['v0.4.0', 'v0.4.0-nightly.20261111.1', 'v0.4.1'])(
    'rejects data from before 0.4.0 whose last producer is %s, so the floor cannot expire it early',
    lastProducer => {
      const dataBefore = (version: string) => ({
        'old-wire': entry({
          kind: 'user-data',
          expires: { dataBefore: version },
          lastProducer,
        }),
      })
      const result = run(createFixture({ entries: dataBefore('0.4.0') }))
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('[invalid-expiry] (old-wire)')
      expect(result.stderr).toContain(`later than its last producer ${lastProducer}`)
      expect(run(createFixture({ entries: dataBefore('0.5.0') })).status).toBe(0)
    },
  )

  it('measures that distance from package.json, not from --at', () => {
    const far = { 'old-wire': entry({ expires: { until: '0.9.0' } }) }
    const result = run(createFixture({ entries: far }), '--at', '0.8.0')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('latest allowed 0.8.0')
  })

  it('counts a `compat` property as a signal: only a marker covers compatibility code', () => {
    const body = "export const x = other({\n  compat: 'old-wire',\n})\n"
    const signals = scanCompatSource('src/sample.ts', body).signals
    expect(signals.map(({ rule, line }) => ({ rule, line }))).toEqual([
      { rule: 'keyword', line: 2 },
    ])
  })
})

describe('compat expiry check: --update-ratchet', () => {
  const files = {
    'src/feature.ts': '// @compat old-wire\nexport const a = 1\n',
    'src/signal.ts': 'export const legacyA = 1\nexport const legacyB = 2\n',
  }
  const readBaseline = (root: string) =>
    JSON.parse(readFileSync(join(root, 'scripts/compat-ratchet.json'), 'utf8'))

  // The baseline is committed and pushed, so it is the one at the merge base.
  const publishedFixture = (baseline: unknown) => {
    const root = createFixture({ files, baseline })
    publishToOrigin(root)
    return root
  }

  it('refuses to write when a total would rise against the merge base and leaves the baseline alone', () => {
    const root = publishedFixture({ keyword: { 'src/signal.ts': 1 } })
    const result = run(root, '--update-ratchet')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('compared with merge base with origin/main (')
    expect(result.stderr).toContain('keyword: total would rise from 1 to 2.')
    expect(result.stderr).toContain(
      '`scripts/compat-ratchet.json` `keyword` 1 -> 2: <category>: <reason>',
    )
    expect(readBaseline(root)).toEqual({ keyword: { 'src/signal.ts': 1 } })
  })

  it('writes the rise when its rule is named, printing the section, and refuses an unused name', () => {
    const root = publishedFixture({ keyword: { 'src/signal.ts': 1 } })

    const unused = run(
      root,
      '--update-ratchet',
      '--accept-rise',
      'keyword',
      '--accept-rise',
      'storage-prefix',
    )
    expect(unused.status).toBe(1)
    expect(unused.stderr).toContain(
      '--accept-rise storage-prefix: this rule neither rises nor retires',
    )
    expect(readBaseline(root)).toEqual({ keyword: { 'src/signal.ts': 1 } })

    const accepted = run(root, '--update-ratchet', '--accept-rise', 'keyword')
    expect(accepted.status).toBe(0)
    expect(accepted.stdout).toContain('## 📈 Ratchet rises')
    expect(readBaseline(root).keyword).toEqual({ 'src/signal.ts': 2 })
  })

  it('accepts a signal in a file the baseline does not list when the total is unchanged', () => {
    const root = publishedFixture({ keyword: { 'src/elsewhere.ts': 2 } })
    const result = run(root, '--update-ratchet')
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('rise: src/signal.ts [keyword] 0 -> 2')
    expect(readBaseline(root).keyword).toEqual({ 'src/signal.ts': 2 })
  })

  it('writes when every count stays the same or goes down', () => {
    const root = publishedFixture({ keyword: { 'src/signal.ts': 5 } })
    expect(run(root, '--update-ratchet').status).toBe(0)
    expect(readBaseline(root).keyword).toEqual({ 'src/signal.ts': 2 })
  })

  it('needs --accept-rise for every rule above 0 when the baseline is absent at the merge base', () => {
    const root = createFixture({ files })
    publishToOrigin(root)

    const refused = run(root, '--update-ratchet')
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain('keyword: total would rise from 0 to 2.')
    expect(() => readBaseline(root)).toThrow()

    const accepted = run(root, '--update-ratchet', '--accept-rise', 'keyword')
    expect(accepted.status).toBe(0)
    expect(readBaseline(root).keyword).toEqual({ 'src/signal.ts': 2 })
  })

  it('refuses to regenerate a baseline that was deleted in a commit, with one more finding', () => {
    const root = publishedFixture({ keyword: { 'src/signal.ts': 2 } })
    git(root, 'rm', '-q', 'scripts/compat-ratchet.json')
    commitAll(root, 'delete the baseline')
    writeRepositoryFile(root, 'src/more.ts', 'export const legacyC = 3\n')

    const result = run(root, '--update-ratchet')

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('keyword: total would rise from 2 to 3.')
    expect(() => readBaseline(root)).toThrow()
  })

  it('does not write the baseline when it scanned 0 files', () => {
    const baseline = { keyword: { 'src/signal.ts': 2 } }
    const root = createFixture({ files: { 'README.md': 'text\n' }, baseline })
    publishToOrigin(root)

    const result = run(root, '--update-ratchet')

    expect(result.status).toBe(1)
    expect(result.stderr).toContain('scanned 0 files')
    expect(readBaseline(root)).toEqual(baseline)
  })

  it('has no flag that regenerates a missing baseline, and takes --accept-rise only with --update-ratchet', () => {
    const root = createFixture({ files })
    // Built at runtime so no file in the repository carries the removed flag.
    const removed = `--${'boot'}strap`
    const bootstrap = run(root, '--update-ratchet', removed)
    expect(bootstrap.status).toBe(1)
    expect(bootstrap.stderr).toContain(`Unknown argument ${removed}`)

    const alone = run(root, '--accept-rise', 'keyword')
    expect(alone.status).toBe(1)
    expect(alone.stderr).toContain('--accept-rise only applies together with --update-ratchet')
  })
})

describe('compat marker parsing', () => {
  const scan = (text: string) => scanCompatSource('src/sample.ts', text)

  it('covers the full span of the next node, leading comments included', () => {
    const text = [
      '// @compat old-wire',
      '/** Explains the shim. */',
      'export function shim(value: number) {',
      '  const legacyValue = value',
      '  return legacyValue',
      '}',
      'export const legacyAfter = 1',
      '',
    ].join('\n')
    const result = scan(text)
    expect(result.problems).toEqual([])
    expect(result.markers).toHaveLength(1)
    expect(text.slice(result.markers[0].start, result.markers[0].end)).toBe(
      [
        '/** Explains the shim. */',
        'export function shim(value: number) {',
        '  const legacyValue = value',
        '  return legacyValue',
        '}',
      ].join('\n'),
    )
    expect(result.signals.map(signal => signal.line)).toEqual([7])
  })

  it('covers a class member and an object property one by one', () => {
    const text = [
      'export class A {',
      '  // @compat old-wire',
      '  legacyField = 1',
      '  legacyOther = 2',
      '}',
      'export const table = {',
      '  // @compat old-wire',
      '  legacyKey: 1,',
      '  legacyOtherKey: 2,',
      '}',
      '',
    ].join('\n')
    expect(scan(text).signals.map(signal => signal.line)).toEqual([4, 9])
  })

  it('rejects a marker that is not directly above a node', () => {
    const detached = scan('// @compat old-wire\n\nexport const a = 1\n')
    expect(detached.problems).toEqual([expect.objectContaining({ line: 1, id: 'old-wire' })])
    expect(detached.markers).toEqual([])

    const dangling = scan('export const a = 1\n// @compat old-wire\n')
    expect(dangling.problems).toHaveLength(1)
  })

  it('rejects a marker without an id and a file marker below line 5', () => {
    expect(scan('// @compat\nexport const a = 1\n').problems[0].message).toContain(
      'needs a registry id',
    )
    const late = scan('\n\n\n\n\n// @compat-file old-wire\nexport const a = 1\n')
    expect(late.problems[0].message).toContain('first 5 lines')
    expect(late.markers).toEqual([])
  })

  it('covers the whole file with @compat-file', () => {
    const result = scan(
      '// @compat-file old-wire\nexport const legacyA = 1\nexport const legacyB = 2\n',
    )
    expect(result.markers[0]).toMatchObject({ id: 'old-wire', file: true })
    expect(result.signals).toEqual([])
  })
  it('covers the node an inline marker precedes, on the same line', () => {
    const text = [
      'export const a = {',
      '  value: first ?? /* @compat old-wire */ legacyFallback,',
      '  other: legacyOther,',
      '}',
      '',
    ].join('\n')
    const result = scan(text)
    expect(result.problems).toEqual([])
    expect(result.markers).toHaveLength(1)
    expect(result.signals.map(signal => signal.line)).toEqual([3])
  })

  it('covers one member of a union, including after a leading bar', () => {
    const text = [
      'export type Kind =',
      "  | 'current'",
      '  // @compat old-wire',
      "  | 'legacy'",
      "  | 'legacyOther'",
      '',
    ].join('\n')
    expect(scan(text).signals.map(signal => signal.line)).toEqual([5])
  })

  it('covers the first term of a logical chain, or a whole right operand', () => {
    const text = [
      'export const ok =',
      '  // @compat old-wire',
      '  legacyA && legacyB && legacyC',
      'export const alsoOk =',
      '  live &&',
      '  // @compat old-wire',
      '  legacyD === legacyE &&',
      '  legacyF',
      '',
    ].join('\n')
    const result = scan(text)
    expect(result.signals.map(signal => signal.text + '@' + signal.line)).toEqual([
      'legacy@3',
      'legacy@3',
      'legacy@8',
    ])
  })
})
