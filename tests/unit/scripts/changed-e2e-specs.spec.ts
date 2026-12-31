import { describe, expect, it } from 'vitest'
import {
  MAX_REPEAT_SPECS,
  REPEAT_EACH,
  baseRevision,
  changedSpecs,
  parseNameStatus,
  readChangedSpecs,
  repeatInvocation,
  runChangedE2eRepeat,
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

  it.each(['R', 'C', 'T', 'U', 'X'])('takes nothing with the status %s', status => {
    expect(changedSpecs([{ status, path: spec('a') }])).toEqual([])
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
      { status: 'M', path: 'x/tests/e2e/a.spec.ts' },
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

describe('readChangedSpecs', () => {
  it('diffs a pull request against the first parent of its merge commit', () => {
    const calls: string[][] = []
    const git = (...args: string[]) => {
      calls.push(args)
      return args[0] === 'rev-list' ? 'merge base head\n' : diff(`A\t${spec('a')}`, 'M\tREADME.md')
    }
    expect(readChangedSpecs({ event: 'pull_request', git })).toEqual({
      base: 'base',
      changed: [spec('a')],
    })
    expect(calls.at(-1)?.slice(-2)).toEqual(['base', 'HEAD'])
  })

  it('refuses a checkout without the base instead of finding nothing', () => {
    expect(() => readChangedSpecs({ event: 'pull_request', git: () => 'merge\n' })).toThrow(
      /merge commit/,
    )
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

describe('runChangedE2eRepeat', () => {
  const shards = [[spec('a'), spec('b')], [spec('c')], [spec('d')]]
  const NO_RENAMES_DIFF = (base: string) => [
    'diff',
    '--name-status',
    '-z',
    '--no-renames',
    base,
    'HEAD',
  ]

  function harness(options: {
    event: string
    gitAnswers?: Record<string, string>
    status?: number
    shards?: string[][]
    shard?: number
    print?: boolean
  }) {
    const gitCalls: string[][] = []
    const spawned: { command: string; args: string[]; env: Record<string, string | undefined> }[] =
      []
    const logs: string[] = []
    let planned = 0
    const answers = options.gitAnswers ?? {}
    const code = runChangedE2eRepeat({
      os: 'ubuntu',
      shard: options.shard ?? 1,
      print: options.print,
      env: { GITHUB_EVENT_NAME: options.event, KEEP: 'yes' },
      git: (...args: string[]) => {
        gitCalls.push(args)
        const key = args.join(' ')
        if (!(key in answers)) {
          throw new Error(`unexpected git call: ${key}`)
        }
        return answers[key]!
      },
      loadShards: () => {
        planned += 1
        return options.shards ?? shards
      },
      spawn: (
        command: string,
        args: string[],
        spawnOptions: { env: Record<string, string | undefined> },
      ) => {
        spawned.push({ command, args, env: spawnOptions.env })
        return { status: options.status ?? 0 }
      },
      log: (line: string) => logs.push(line),
    })
    return { code, gitCalls, spawned, logs, planned: () => planned }
  }
  const pullRequest = (changed: string[], status = 0) => ({
    event: 'pull_request',
    status,
    gitAnswers: {
      'rev-list --parents -n 1 HEAD': 'head base other\n',
      [NO_RENAMES_DIFF('base').join(' ')]: changed.map(path => `M\0${path}\0`).join(''),
    },
  })

  it('diffs a pull request from the first parent of the merge commit, with --no-renames', () => {
    const { gitCalls } = harness(pullRequest([spec('a')]))
    expect(gitCalls).toEqual([
      ['rev-list', '--parents', '-n', '1', 'HEAD'],
      NO_RENAMES_DIFF('base'),
    ])
  })

  it('counts a renamed spec as added: git is asked for no renames, so it lists a delete and an add', () => {
    const { spawned } = harness({
      event: 'pull_request',
      gitAnswers: {
        'rev-list --parents -n 1 HEAD': 'head base other',
        [NO_RENAMES_DIFF('base').join(' ')]: `D\0${spec('old')}\0A\0${spec('a')}\0`,
      },
    })
    expect(spawned).toHaveLength(1)
    expect(spawned[0]!.args).toContain(fileFilter(spec('a')))
    expect(spawned[0]!.args).not.toContain(fileFilter(spec('old')))
  })

  it('diffs a manual run from the merge base with main, after fetching main', () => {
    const { gitCalls } = harness({
      event: 'workflow_dispatch',
      gitAnswers: {
        'fetch --no-tags origin +main:refs/remotes/origin/main': '',
        'merge-base origin/main HEAD': 'mergebase\n',
        [NO_RENAMES_DIFF('mergebase').join(' ')]: '',
      },
    })
    expect(gitCalls).toEqual([
      ['fetch', '--no-tags', 'origin', '+main:refs/remotes/origin/main'],
      ['merge-base', 'origin/main', 'HEAD'],
      NO_RENAMES_DIFF('mergebase'),
    ])
  })

  it('does not look at a pull request merge commit for a manual run, nor fetch for a pull request', () => {
    const pr = harness(pullRequest([]))
    expect(pr.gitCalls.some(call => call[0] === 'fetch')).toBe(false)
    const manual = harness({
      event: 'workflow_dispatch',
      gitAnswers: {
        'fetch --no-tags origin +main:refs/remotes/origin/main': '',
        'merge-base origin/main HEAD': 'm',
        [NO_RENAMES_DIFF('m').join(' ')]: '',
      },
    })
    expect(manual.gitCalls.some(call => call[0] === 'rev-list')).toBe(false)
  })

  it('refuses a pull request checkout that is not a merge commit, and a push run', () => {
    expect(() =>
      harness({
        event: 'pull_request',
        gitAnswers: { 'rev-list --parents -n 1 HEAD': 'head only' },
      }),
    ).toThrow(/merge commit/)
    expect(() => harness({ event: 'push' })).toThrow(/push/)
  })

  it('runs Playwright for the changed specs of its shard and passes its exit code on', () => {
    const run = harness(pullRequest([spec('a'), spec('c')]))
    expect(run.code).toBe(0)
    expect(run.spawned).toHaveLength(1)
    expect(run.spawned[0]!.command).toBe('pnpm')
    expect(run.spawned[0]!.args).toEqual(
      expect.arrayContaining([fileFilter(spec('a')), '--repeat-each', '2', '--retries', '0']),
    )
    expect(run.spawned[0]!.args).not.toContain(fileFilter(spec('c')))
    expect(run.spawned[0]!.env.KEEP).toBe('yes')
    expect(run.logs.join('\n')).toContain(spec('c'))
  })

  it.each([1, 3, 137])(
    'returns the exit status %i of a failed repeat and says it failed in the repeat',
    status => {
      const run = harness(pullRequest([spec('a')], status))
      expect(run.code).toBe(status)
      expect(run.logs.join('\n')).toContain('::error::')
      expect(run.logs.join('\n')).toContain('failed in the repeat of a changed spec')
    },
  )

  it('treats a child that did not exit as a failure', () => {
    const code = runChangedE2eRepeat({
      os: 'ubuntu',
      shard: 1,
      env: { GITHUB_EVENT_NAME: 'pull_request' },
      git: (...args: string[]) => (args[0] === 'rev-list' ? 'h base o' : `M\0${spec('a')}\0`),
      loadShards: () => shards,
      spawn: () => ({ status: null }),
      log: () => {},
    })
    expect(code).toBe(1)
  })

  it('does nothing, and plans nothing, when no spec changed', () => {
    const run = harness(pullRequest(['src/main.ts']))
    expect(run.code).toBe(0)
    expect(run.spawned).toEqual([])
    expect(run.planned()).toBe(0)
    expect(run.logs.join('\n')).toContain('Nothing to repeat')
  })

  it('names changed specs that no Ubuntu shard runs, and does not repeat them', () => {
    const run = harness(pullRequest([spec('only-windows')]))
    expect(run.spawned).toEqual([])
    expect(run.logs.join('\n')).toContain(spec('only-windows'))
  })

  it('prints the selection and runs nothing with --print', () => {
    const run = harness({ ...pullRequest([spec('a')]), print: true })
    expect(run.spawned).toEqual([])
    expect(run.logs.join('\n')).toContain('repeats')
  })

  it.each([
    ['ubuntu', 0],
    ['ubuntu', 1.5],
    ['macos', 1],
  ])('refuses the usage os %s shard %s', (os, shard) => {
    expect(() =>
      runChangedE2eRepeat({
        os,
        shard,
        env: {},
        git: () => '',
        loadShards: () => shards,
        spawn: () => ({ status: 0 }),
        log: () => {},
      }),
    ).toThrow(/Usage/)
  })

  describe('the cap', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => spec(`m${index}`))
    const withShard = (count: number) => ({
      ...pullRequest(many(count)),
      shards: [many(count)],
    })

    it(`repeats ${MAX_REPEAT_SPECS} changed specs in a shard`, () => {
      expect(MAX_REPEAT_SPECS).toBe(10)
      const run = harness(withShard(10))
      expect(run.spawned).toHaveLength(1)
    })

    it('skips the repeat of 11, passes, and says why in one line', () => {
      const run = harness(withShard(11))
      expect(run.spawned).toEqual([])
      expect(run.code).toBe(0)
      const capLines = run.logs.filter(line => line.includes('refactor'))
      expect(capLines).toHaveLength(1)
      expect(capLines[0]).toContain('11')
    })

    it('counts the specs of the shard, not of the whole change', () => {
      const all = many(12)
      const run = harness({
        ...pullRequest(all),
        shards: [all.slice(0, 6), all.slice(6)],
      })
      expect(run.spawned).toHaveLength(1)
    })
  })
})
