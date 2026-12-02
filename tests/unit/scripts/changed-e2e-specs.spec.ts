import { describe, expect, it } from 'vitest'
import {
  REPEAT_EACH,
  baseRevision,
  changedSpecs,
  parseNameStatus,
  repeatInvocation,
  selectRepeatSpecs,
} from '../../../scripts/lib/changed-e2e-specs.mjs'
import { fileFilter, lowestShard } from '../../../scripts/lib/e2e-shards.mjs'

// `git diff --name-status -z --no-renames`: status, NUL, path, NUL.
const diff = (...entries: string[]) =>
  entries.map(entry => entry.replace('\t', '\0')).join('\0') + '\0'
const spec = (name: string) => `tests/e2e/${name}.spec.ts`

describe('parseNameStatus', () => {
  it('reads the NUL separated output of git diff --name-status -z', () => {
    expect(parseNameStatus(diff(`A\t${spec('a')}`, 'M\tREADME.md', 'D\tgone.ts'))).toEqual([
      { status: 'A', path: spec('a') },
      { status: 'M', path: 'README.md' },
      { status: 'D', path: 'gone.ts' },
    ])
  })

  it('reads an empty diff as nothing', () => {
    expect(parseNameStatus('')).toEqual([])
  })

  it('keeps paths with spaces and non-ASCII characters whole', () => {
    expect(parseNameStatus(diff('M\ttests/e2e/a b/é.spec.ts'))).toEqual([
      { status: 'M', path: 'tests/e2e/a b/é.spec.ts' },
    ])
  })
})

describe('changedSpecs', () => {
  it('takes the E2E spec files the change added or modified', () => {
    const entries = parseNameStatus(diff(`A\t${spec('added')}`, `M\t${spec('modified')}`))
    expect(changedSpecs(entries)).toEqual([spec('added'), spec('modified')])
  })

  it('never takes a deleted spec', () => {
    expect(changedSpecs([{ status: 'D', path: spec('deleted') }])).toEqual([])
  })

  it('takes a renamed spec by its new path only', () => {
    const entries = parseNameStatus(diff(`D\t${spec('old')}`, `A\t${spec('new')}`))
    expect(changedSpecs(entries)).toEqual([spec('new')])
  })

  it('never takes a changed helper, a fixture or a file that only imports one', () => {
    const entries = [
      { status: 'M', path: 'tests/e2e/workspace-canvas.helpers.ts' },
      { status: 'M', path: 'tests/e2e/fixtures/data.json' },
      { status: 'M', path: 'tests/support/e2e/launch.ts' },
      { status: 'M', path: 'src/app/main/index.ts' },
    ]
    expect(changedSpecs(entries)).toEqual([])
  })

  it('does not take specs of other suites or unit tests', () => {
    const entries = [
      { status: 'M', path: 'tests/e2e-web-canvas/a.spec.ts' },
      { status: 'M', path: 'tests/unit/app/a.spec.ts' },
      { status: 'M', path: 'tests/e2e/a.spec.tsx' },
    ]
    expect(changedSpecs(entries)).toEqual([])
  })

  it('takes a spec in a subdirectory, once, in path order', () => {
    const entries = [
      { status: 'M', path: spec('b') },
      { status: 'M', path: 'tests/e2e/nested/c.spec.ts' },
      { status: 'M', path: spec('b') },
      { status: 'A', path: spec('a') },
    ]
    expect(changedSpecs(entries)).toEqual([spec('a'), spec('b'), 'tests/e2e/nested/c.spec.ts'])
  })
})

describe('selectRepeatSpecs', () => {
  const shards = [[spec('a'), spec('b')], [spec('c')], [spec('d')]]

  it('repeats the changed specs the shard planner assigned to this shard', () => {
    const selection = selectRepeatSpecs({
      changed: [spec('a'), spec('c')],
      shards,
      current: 1,
    })
    expect(selection.repeat).toEqual([spec('a')])
    expect(selection.elsewhere).toEqual([spec('c')])
  })

  it('names the changed specs that no shard runs, and repeats none of them', () => {
    const selection = selectRepeatSpecs({
      changed: [spec('a'), spec('only-windows')],
      shards,
      current: 1,
    })
    expect(selection.repeat).toEqual([spec('a')])
    expect(selection.notRun).toEqual([spec('only-windows')])
  })

  it('selects nothing when nothing changed', () => {
    expect(selectRepeatSpecs({ changed: [], shards, current: 2 })).toEqual({
      repeat: [],
      elsewhere: [],
      notRun: [],
    })
  })

  it('assigns every changed spec of the plan to exactly one shard', () => {
    const changed = [spec('a'), spec('b'), spec('c'), spec('d')]
    const picked = [1, 2, 3].flatMap(
      current => selectRepeatSpecs({ changed, shards, current }).repeat,
    )
    expect(picked.sort()).toEqual(changed)
  })
})

describe('baseRevision', () => {
  it('diffs a pull request from the first parent of its merge commit', () => {
    expect(baseRevision({ event: 'pull_request', parents: ['base', 'head'] })).toBe('base')
  })

  it('refuses a pull request checkout that is not a merge commit, instead of guessing', () => {
    expect(() => baseRevision({ event: 'pull_request', parents: ['only'] })).toThrow(/merge commit/)
    expect(() => baseRevision({ event: 'pull_request', parents: [] })).toThrow(/merge commit/)
  })

  it('diffs a manual run from its merge base with main', () => {
    expect(baseRevision({ event: 'workflow_dispatch', mergeBase: 'abc' })).toBe('abc')
    expect(() => baseRevision({ event: 'workflow_dispatch' })).toThrow(/merge base/)
  })

  it('has no base for a push run: the repeat never runs there', () => {
    expect(() => baseRevision({ event: 'push', parents: ['a', 'b'] })).toThrow(/push/)
  })
})

describe('repeatInvocation', () => {
  const invocation = repeatInvocation({
    files: [spec('a'), spec('b')],
    os: 'ubuntu',
    shard: 3,
    env: {
      OPENCOVE_E2E_RETRIES: '0',
      OPENCOVE_E2E_JSON_REPORT: 'artifacts/e2e-durations/ubuntu-3.json',
      OPENCOVE_E2E_SHARD_PLAN: '{"os":"ubuntu"}',
    },
  })

  it('repeats the files twice more with retries off', () => {
    expect(REPEAT_EACH).toBe(2)
    expect(invocation.args).toEqual([
      'test:e2e',
      '--',
      fileFilter(spec('a')),
      fileFilter(spec('b')),
      '--repeat-each',
      '2',
      '--retries',
      '0',
    ])
  })

  it('never writes where the duration summary, the budget or the judge read', () => {
    const report = invocation.env.OPENCOVE_E2E_JSON_REPORT
    expect(report).toBe('artifacts/e2e-repeat/ubuntu-3.json')
    expect(report).not.toContain('e2e-durations')
    expect(invocation.env.OPENCOVE_E2E_SHARD_PLAN).toBeUndefined()
  })

  it('selects the files by the filters, not by a pattern of the shard run', () => {
    expect(invocation.env.OPENCOVE_E2E_TEST_MATCH).toBe('**/*.spec.ts')
    expect(invocation.env.OPENCOVE_E2E_RETRIES).toBe('0')
  })

  it('refuses to run without files, which would run the whole suite', () => {
    expect(() => repeatInvocation({ files: [], os: 'ubuntu', shard: 1, env: {} })).toThrow(
      /no files/,
    )
  })
})

describe('lowestShard', () => {
  it('names the shard with the smallest estimate, the lowest number on a tie', () => {
    expect(
      lowestShard([
        { shard: 1, estimatedMs: 30 },
        { shard: 2, estimatedMs: 20 },
        { shard: 3, estimatedMs: 20 },
      ]),
    ).toBe(2)
  })
})
