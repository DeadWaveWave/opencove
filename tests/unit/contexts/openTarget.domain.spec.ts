import { describe, expect, it } from 'vitest'
import {
  OPEN_TARGET_LIMITS,
  classifyOpenTargetProgram,
  collectOpenTargetMatchGlobs,
  expandOpenTargetArgs,
  matchOpenTargetGlob,
  matchesOpenTargetGlob,
  normalizeStoredOpenTargets,
  parseOpenTargetArg,
  validateOpenTargets,
} from '../../../src/contexts/workspace/domain/openTarget'

const target = (overrides: Record<string, unknown> = {}) => ({
  id: 'a1',
  name: 'Rider',
  program: 'rider64.exe',
  args: ['{match:*.sln}'],
  enabled: true,
  ...overrides,
})

const fixedIds = () => {
  let next = 0
  return () => `generated-${(next += 1)}`
}

describe('open target validation (write path)', () => {
  it('accepts a complete target and trims name and program', () => {
    const result = validateOpenTargets([target({ name: '  Rider  ', program: ' rider64.exe ' })])
    expect(result).toEqual({
      ok: true,
      targets: [
        { id: 'a1', name: 'Rider', program: 'rider64.exe', args: ['{match:*.sln}'], enabled: true },
      ],
    })
  })

  it('reports field-level errors and saves nothing when any entry is invalid', () => {
    const result = validateOpenTargets([
      target(),
      target({ id: 'b2', name: '   ', program: '' }),
      target({ id: 'c3', args: ['{nope}', 'ok'] }),
    ])

    expect(result).toEqual({
      ok: false,
      errors: [
        { index: 1, field: 'name', reason: 'required' },
        { index: 1, field: 'program', reason: 'required' },
        { index: 2, field: 'args', reason: 'invalid_placeholder', line: 1 },
      ],
    })
  })

  it('rejects control characters, NUL and over-long values', () => {
    const result = validateOpenTargets([
      target({ name: 'a\u0000b' }),
      target({ id: 'b', program: 'x\ny' }),
      target({ id: 'c', args: ['fine', 'tab\there'] }),
      target({ id: 'd', name: 'n'.repeat(OPEN_TARGET_LIMITS.maxName + 1) }),
      target({ id: 'e', program: 'p'.repeat(OPEN_TARGET_LIMITS.maxProgram + 1) }),
      target({ id: 'f', args: ['x'.repeat(OPEN_TARGET_LIMITS.maxArgLength + 1)] }),
    ])

    expect(result).toEqual({
      ok: false,
      errors: [
        { index: 0, field: 'name', reason: 'invalid_characters' },
        { index: 1, field: 'program', reason: 'invalid_characters' },
        { index: 2, field: 'args', reason: 'invalid_characters', line: 2 },
        { index: 3, field: 'name', reason: 'too_long' },
        { index: 4, field: 'program', reason: 'too_long' },
        { index: 5, field: 'args', reason: 'too_long', line: 1 },
      ],
    })
  })

  it('rejects too many arguments and too many targets', () => {
    const tooManyArgs = validateOpenTargets([
      target({ args: Array.from({ length: OPEN_TARGET_LIMITS.maxArgs + 1 }, () => 'x') }),
    ])
    expect(tooManyArgs).toEqual({
      ok: false,
      errors: [{ index: 0, field: 'args', reason: 'too_many' }],
    })

    const tooManyTargets = validateOpenTargets(
      Array.from({ length: OPEN_TARGET_LIMITS.maxTargets + 1 }, (_, index) =>
        target({ id: `t${index}` }),
      ),
    )
    expect(tooManyTargets).toEqual({
      ok: false,
      errors: [{ index: -1, field: 'targets', reason: 'too_many' }],
    })
  })

  it('rejects entries that are not objects and a non-array list', () => {
    expect(validateOpenTargets([null, 'x', 3])).toEqual({
      ok: false,
      errors: [
        { index: 0, field: 'targets', reason: 'not_an_object' },
        { index: 1, field: 'targets', reason: 'not_an_object' },
        { index: 2, field: 'targets', reason: 'not_an_object' },
      ],
    })
    expect(validateOpenTargets({ targets: [] })).toEqual({
      ok: false,
      errors: [{ index: -1, field: 'targets', reason: 'not_an_object' }],
    })
  })

  it('treats empty arguments as the folder, and regenerates duplicate or missing ids', () => {
    const result = validateOpenTargets(
      [target({ args: [] }), target({ name: 'Two' }), target({ id: undefined, name: 'Three' })],
      fixedIds(),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) {
      return
    }
    expect(result.targets.map(entry => entry.id)).toEqual(['a1', 'generated-1', 'generated-2'])
    expect(result.targets[0].args).toEqual([])
  })

  it('strips unknown fields so nothing but the five fields is stored', () => {
    const result = validateOpenTargets([target({ shell: true, env: { A: '1' }, cwd: '/' })])
    expect(result).toEqual({
      ok: true,
      targets: [
        { id: 'a1', name: 'Rider', program: 'rider64.exe', args: ['{match:*.sln}'], enabled: true },
      ],
    })
  })
})

describe('open target normalization (read path)', () => {
  it('drops invalid entries instead of failing the whole list', () => {
    const targets = normalizeStoredOpenTargets(
      {
        version: 1,
        targets: [
          target(),
          target({ id: 'bad', program: '' }),
          null,
          target({ id: 'b', name: 'B' }),
        ],
      },
      fixedIds(),
    )
    expect(targets.map(entry => entry.id)).toEqual(['a1', 'b'])
  })

  it('returns an empty list for a wrong version, a wrong shape or garbage', () => {
    expect(normalizeStoredOpenTargets({ version: 2, targets: [target()] })).toEqual([])
    expect(normalizeStoredOpenTargets({ version: 1, targets: 'x' })).toEqual([])
    expect(normalizeStoredOpenTargets('x')).toEqual([])
    expect(normalizeStoredOpenTargets(null)).toEqual([])
  })

  it('clamps the list and regenerates duplicate ids', () => {
    const many = Array.from({ length: OPEN_TARGET_LIMITS.maxTargets + 5 }, () => target())
    const targets = normalizeStoredOpenTargets({ version: 1, targets: many }, fixedIds())
    expect(targets).toHaveLength(OPEN_TARGET_LIMITS.maxTargets)
    expect(new Set(targets.map(entry => entry.id)).size).toBe(OPEN_TARGET_LIMITS.maxTargets)
  })
})

describe('open target placeholders', () => {
  it('parses text, placeholders and escaped braces', () => {
    expect(parseOpenTargetArg('--cwd={path}/x')).toEqual([
      { type: 'text', value: '--cwd=' },
      { type: 'path' },
      { type: 'text', value: '/x' },
    ])
    expect(parseOpenTargetArg('{projectRoot}')).toEqual([{ type: 'projectRoot' }])
    expect(parseOpenTargetArg('{match:*.sln}')).toEqual([{ type: 'match', glob: '*.sln' }])
    expect(parseOpenTargetArg('{{path}}')).toEqual([{ type: 'text', value: '{path}' }])
  })

  it.each([
    '{nope}',
    '{path',
    'path}',
    '{match:}',
    '{match:a/b}',
    '{match:a\\b}',
    '{match:..}',
    '{match:../x}',
    '{match:{path}}',
    '{ path }',
    '{Path}',
    '{match:*.sln',
  ])('rejects %s', arg => {
    expect(parseOpenTargetArg(arg)).toBeNull()
  })

  it('lists the distinct globs an argument list uses', () => {
    expect(
      collectOpenTargetMatchGlobs(['{path}', '{match:*.sln}', 'x{match:*.sln}', '{match:a?}']),
    ).toEqual(['*.sln', 'a?'])
  })

  const context = {
    path: '/work/app',
    projectRoot: '/work',
    matchPath: (glob: string) => (glob === '*.sln' ? '/work/app/App.sln' : null),
  }

  it('expands each argument into exactly one element', () => {
    expect(
      expandOpenTargetArgs(['--root', '{projectRoot}', '{path}/x', '{match:*.sln}'], context),
    ).toEqual({
      ok: true,
      args: ['--root', '/work', '/work/app/x', '/work/app/App.sln'],
    })
  })

  it('uses the folder when there are no arguments', () => {
    expect(expandOpenTargetArgs([], context)).toEqual({ ok: true, args: ['/work/app'] })
  })

  it('refuses when a {match:} has no match', () => {
    expect(expandOpenTargetArgs(['{match:*.csproj}'], context)).toEqual({
      ok: false,
      reason: 'no_match',
    })
  })

  it.each([
    'a b',
    '"x"',
    "'x'",
    '&calc',
    '%PATH%',
    '$(id)',
    '`id`',
    '--flag',
    '-rf',
    'ünï cödé 日本語',
    'C:\\dir\\',
    'a;b|c>d',
    '{path}',
    '{{',
  ])('inserts the hostile value %s as one element and never re-scans it', hostile => {
    const result = expandOpenTargetArgs(['pre-{path}', '{projectRoot}'], {
      ...context,
      path: hostile,
      projectRoot: hostile,
    })
    expect(result).toEqual({ ok: true, args: [`pre-${hostile}`, hostile] })
  })

  it('does not re-scan a matched file name that looks like a placeholder', () => {
    const result = expandOpenTargetArgs(['{match:*}'], {
      ...context,
      matchPath: () => '/work/app/{path}.sln',
    })
    expect(result).toEqual({ ok: true, args: ['/work/app/{path}.sln'] })
  })
})

describe('open target {match:} glob', () => {
  const names = ['readme.md', 'b.SLN', 'A.sln', 'c.slnx', 'x.sln.bak', '.hidden.sln']

  it('returns null without a match', () => {
    expect(matchOpenTargetGlob(names, '*.csproj')).toBeNull()
    expect(matchOpenTargetGlob([], '*')).toBeNull()
  })

  it('returns the one match', () => {
    expect(matchOpenTargetGlob(names, 'readme.*')).toBe('readme.md')
  })

  it('returns the first of several in case-insensitive name order, ignoring case when matching', () => {
    expect(matchOpenTargetGlob(names, '*.sln')).toBe('.hidden.sln')
    expect(matchOpenTargetGlob(['b.sln', 'A.sln', 'C.sln'], '*.sln')).toBe('A.sln')
    expect(matchOpenTargetGlob(['b.SLN', 'a.sln'], '*.sln')).toBe('a.sln')
  })

  it('supports ? and treats every other character literally', () => {
    expect(matchOpenTargetGlob(['a1.x', 'a22.x', 'a(1).x', 'a.x'], 'a?.x')).toBe('a1.x')
    expect(matchOpenTargetGlob(['a(1).x', 'a1.x'], 'a(1).x')).toBe('a(1).x')
    expect(matchOpenTargetGlob(['aXb'], 'a.b')).toBeNull()
    expect(matchOpenTargetGlob(['a+b'], 'a+b')).toBe('a+b')
  })
})

describe('open target program', () => {
  it.each([
    ['code', { kind: 'bare', name: 'code' }],
    ['Rider 2025.3', { kind: 'bare', name: 'Rider 2025.3' }],
    ['Foo.app/', { kind: 'bare', name: 'Foo.app' }],
    ['/usr/bin/code', { kind: 'absolute', path: '/usr/bin/code' }],
    ['/Applications/Rider.app/', { kind: 'absolute', path: '/Applications/Rider.app' }],
    ['C:\\tools\\code.exe', { kind: 'absolute', path: 'C:\\tools\\code.exe' }],
    ['C:/tools/code.exe', { kind: 'absolute', path: 'C:/tools/code.exe' }],
    ['\\\\server\\share\\code.exe', { kind: 'absolute', path: '\\\\server\\share\\code.exe' }],
    ['bin/tool.sh', { kind: 'relative' }],
    ['./tool', { kind: 'relative' }],
    ['../tool', { kind: 'relative' }],
    ['~/bin/tool', { kind: 'relative' }],
    ['bin\\tool.exe', { kind: 'relative' }],
    ['C:tool.exe', { kind: 'relative' }],
  ])('classifies %s', (program, expected) => {
    expect(classifyOpenTargetProgram(program)).toEqual(expected)
  })

  it.each(['bin/tool.sh', './tool', '..\\tool.exe', '~/bin/tool'])(
    'refuses the relative program %s at save time',
    program => {
      expect(validateOpenTargets([target({ program })])).toEqual({
        ok: false,
        errors: [{ index: 0, field: 'program', reason: 'relative_program' }],
      })
    },
  )

  it('drops a stored relative program on read instead of ever running it', () => {
    const stored = {
      version: 1,
      targets: [target({ program: 'bin/tool.sh' }), target({ id: 'b2' })],
    }
    expect(normalizeStoredOpenTargets(stored, fixedIds()).map(entry => entry.id)).toEqual(['b2'])
  })
})

describe('open target limits and characters', () => {
  it('accepts a name of 80 characters and refuses 81', () => {
    const ok = validateOpenTargets([target({ name: 'n'.repeat(OPEN_TARGET_LIMITS.maxName) })])
    expect(ok.ok).toBe(true)
    expect(
      validateOpenTargets([target({ name: 'n'.repeat(OPEN_TARGET_LIMITS.maxName + 1) })]),
    ).toEqual({
      ok: false,
      errors: [{ index: 0, field: 'name', reason: 'too_long' }],
    })
  })

  it('refuses DEL and C0 controls in name, program and arguments', () => {
    for (const bad of ['a\u007fb', 'a\u0000b', 'a\u001bb']) {
      expect(validateOpenTargets([target({ name: bad })]).ok).toBe(false)
      expect(validateOpenTargets([target({ program: bad })]).ok).toBe(false)
      expect(validateOpenTargets([target({ args: [bad] })]).ok).toBe(false)
    }
  })

  it('treats a missing enabled as on and only an explicit false as off', () => {
    const { enabled: _enabled, ...withoutEnabled } = target()
    const result = validateOpenTargets([withoutEnabled, target({ id: 'b2', enabled: false })])
    expect(result.ok && result.targets.map(entry => entry.enabled)).toEqual([true, false])
  })

  it('keeps an id of 64 characters and replaces one of 65', () => {
    const result = validateOpenTargets(
      [target({ id: 'a'.repeat(64) }), target({ id: 'b'.repeat(65) })],
      fixedIds(),
    )
    expect(result.ok && result.targets.map(entry => entry.id)).toEqual([
      'a'.repeat(64),
      'generated-1',
    ])
  })

  it('refuses more than 8 stars in a {match:} glob', () => {
    expect(parseOpenTargetArg('{match:********}')).not.toBeNull()
    expect(parseOpenTargetArg('{match:*********}')).toBeNull()
  })
})

describe('open target glob matching is linear', () => {
  it('finishes a 6-star glob on a 120-character name in under 50 ms', () => {
    const name = 'a'.repeat(120)
    const started = performance.now()
    expect(matchesOpenTargetGlob(name, '*a*a*a*a*a*b')).toBe(false)
    expect(matchOpenTargetGlob([name, `${name}b`], '*a*a*a*a*a*b')).toBe(`${name}b`)
    expect(performance.now() - started).toBeLessThan(50)
  })

  it.each([
    ['App.sln', '*.sln', true],
    ['APP.SLN', '*.sln', true],
    ['app.slnx', '*.sln', false],
    ['a', '?', true],
    ['ab', '?', false],
    ['abc', 'a*c', true],
    ['abbc', 'a*c', true],
    ['ac', 'a*c', true],
    ['acb', 'a*c', false],
    ['', '*', true],
    ['x', '', false],
  ])('matches %s against %s: %s', (name, glob, expected) => {
    expect(matchesOpenTargetGlob(name, glob)).toBe(expected)
  })
})
