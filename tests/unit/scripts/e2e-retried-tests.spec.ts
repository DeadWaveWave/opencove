import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { collectRetriedTests } from '../../../scripts/lib/e2e-retried-tests.mjs'
import {
  formatAnnotation,
  formatSummary,
  parseArguments,
} from '../../../scripts/check-e2e-retried-tests.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')
const script = resolve(rootDir, 'scripts/check-e2e-retried-tests.mjs')

// Playwright's JSON reporter writes each error as its message, then a source snippet and a stack.
const SNIPPET =
  '\n\n  316 |     try {\n> 317 |       await window.reload()\n      |                    ^'
const RELOAD_CRASHED = `Error: page.reload: Page crashed\nCall log:\n  - waiting for navigation${SNIPPET}`
const ASSERTION = 'Error: expect(received).toBeLessThanOrEqual(expected)\n\nExpected: <= 1'

interface Attempt {
  status: string
  /** The attempt's errors in order; the first is the one that failed it. */
  messages?: string[]
}

function result(attempt: Attempt, retry: number) {
  const errors = (attempt.messages ?? []).map(message => ({ message }))
  return {
    retry,
    status: attempt.status,
    ...(errors.length ? { error: errors[0] } : {}),
    errors,
    attachments: [],
  }
}

type Spec = ReturnType<typeof spec>

function spec(title: string, status: string, attempts: Attempt[], expectedStatus = 'passed') {
  return {
    title,
    file: 'x.windows.spec.ts',
    tests: [{ status, expectedStatus, results: attempts.map(result) }],
  }
}

function report(specs: Spec[], nested: Spec[] = []) {
  return {
    errors: [],
    suites: [
      {
        title: 'x.windows.spec.ts',
        file: 'tests\\e2e\\x.windows.spec.ts',
        specs,
        suites: nested.length ? [{ title: 'group', specs: nested }] : [],
      },
    ],
  }
}

const passed: Attempt = { status: 'passed' }
const asserted: Attempt = { status: 'failed', messages: [ASSERTION] }
const flaky = (title: string, first: Attempt) => spec(title, 'flaky', [first, passed])

describe('collectRetriedTests', () => {
  it('lists no test for a run in which no test needed a retry', () => {
    const run = report([
      spec('passes', 'expected', [passed]),
      spec('is skipped', 'skipped', [{ status: 'skipped' }]),
      spec('fails twice', 'unexpected', [asserted, asserted]),
    ])
    expect(collectRetriedTests(run)).toEqual([])
  })

  it('names a retried test by its path, also in a nested suite, with the first line of its error', () => {
    const run = report(
      [flaky('asserts', asserted)],
      [flaky('seeds', { status: 'failed', messages: [RELOAD_CRASHED] })],
    )
    expect(collectRetriedTests(run)).toEqual([
      {
        id: 'tests/e2e/x.windows.spec.ts › asserts',
        problems: ['Error: expect(received).toBeLessThanOrEqual(expected)'],
      },
      {
        id: 'tests/e2e/x.windows.spec.ts › group › seeds',
        problems: ['Error: page.reload: Page crashed'],
      },
    ])
  })

  it('keeps the first error of an attempt only, and one entry per failed attempt', () => {
    const twice = spec('asserts', 'flaky', [
      { status: 'failed', messages: [ASSERTION, RELOAD_CRASHED] },
      { status: 'timedOut' },
      passed,
    ])
    expect(collectRetriedTests(report([twice]))[0].problems).toEqual([
      'Error: expect(received).toBeLessThanOrEqual(expected)',
      'status timedOut',
    ])
  })

  it('reads a message through the colour codes that Playwright leaves in the report', () => {
    const coloured = flaky('asserts', {
      status: 'failed',
      messages: ['\u001b[2mexpect(\u001b[22mreceived\u001b[2m)\u001b[22m.toBe()'],
    })
    expect(collectRetriedTests(report([coloured]))[0].problems).toEqual(['expect(received).toBe()'])
  })

  it('says so when the report lists no failed attempt for a retried test', () => {
    expect(collectRetriedTests(report([spec('odd', 'flaky', [passed])]))[0].problems).toEqual([
      'the report lists no failed attempt for it',
    ])
  })

  it('takes the attempt that passed as the failure of a test that is expected to fail', () => {
    // `test.fail()`: the failure is what was expected, and the pass is what went wrong.
    const expectedToFail = spec('known bug', 'flaky', [passed, asserted], 'failed')
    expect(collectRetriedTests(report([expectedToFail]))[0].problems).toEqual(['status passed'])
  })
})

describe('formatAnnotation', () => {
  it('escapes what would end the command or one of its parts', () => {
    expect(formatAnnotation('warning', 'a: b, 100%\r\n', 'x: y, 100%\r\nz')).toBe(
      '::warning title=a%3A b%2C 100%25%0D%0A::x: y, 100%25%0D%0Az',
    )
  })
})

describe('formatSummary', () => {
  it('lists every retried test and its failed attempts in a table', () => {
    const retried = [
      { id: 'a | <b> & c', problems: ['first\r\nsecond', 'third | fourth'] },
      { id: 'd', problems: ['status timedOut'] },
    ]
    expect(formatSummary(retried)).toBe(
      [
        '### E2E tests that passed only on a retry',
        '',
        '| Test | Failed attempts |',
        '| --- | --- |',
        '| a &#124; &lt;b&gt; &amp; c | first second; third &#124; fourth |',
        '| d | status timedOut |',
        '',
      ].join('\n'),
    )
  })

  it('is empty for a run without retried tests', () => {
    expect(formatSummary([])).toBe('')
  })
})

describe('check-e2e-retried-tests.mjs', () => {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  function workspace(text: string) {
    const directory = mkdtempSync(join(tmpdir(), 'e2e-retried-'))
    directories.push(directory)
    const reportPath = join(directory, 'report.json')
    writeFileSync(reportPath, text)
    return {
      reportPath,
      output: join(directory, 'output.txt'),
      summary: join(directory, 'summary.md'),
    }
  }

  function runScript(args: string[], paths?: { output: string; summary: string }) {
    return spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_OUTPUT: paths?.output ?? '',
        GITHUB_STEP_SUMMARY: paths?.summary ?? '',
      },
    })
  }

  it.each([
    [[]],
    [['a.json', 'b.json']],
    [['report.json', '--report-only']],
    [['report.json', '--enforce']],
    [['-report.json']],
  ])('refuses the arguments %j', args => {
    expect(() => parseArguments(args)).toThrow('Usage:')
  })

  it('reads the report path', () => {
    expect(parseArguments(['r.json'])).toEqual({ reportPath: 'r.json' })
  })

  it('reports a retried test as a warning and in the summary, and passes', () => {
    const paths = workspace(JSON.stringify(report([flaky('seeds, 100%: ok', asserted)])))
    writeFileSync(paths.summary, 'earlier step\n')
    writeFileSync(paths.output, 'earlier=1\n')
    const done = runScript([paths.reportPath], paths)
    expect(done.status).toBe(0)
    expect(done.stdout).toBe(
      '::warning title=Test passed only on a retry::tests/e2e/x.windows.spec.ts › seeds, 100%25: ok: Error: expect(received).toBeLessThanOrEqual(expected)\n',
    )
    expect(readFileSync(paths.output, 'utf8')).toBe('earlier=1\nretried=true\n')
    expect(readFileSync(paths.summary, 'utf8')).toBe(
      [
        'earlier step',
        '### E2E tests that passed only on a retry',
        '',
        '| Test | Failed attempts |',
        '| --- | --- |',
        '| tests/e2e/x.windows.spec.ts › seeds, 100%: ok | Error: expect(received).toBeLessThanOrEqual(expected) |',
        '',
      ].join('\n'),
    )
  })

  it('passes a run whose report holds a failed test: the E2E step fails the job for it', () => {
    const paths = workspace(
      JSON.stringify(report([spec('fails twice', 'unexpected', [asserted, asserted])])),
    )
    const done = runScript([paths.reportPath], paths)
    expect(done.status).toBe(0)
    expect(done.stdout).toBe('[e2e-retried] No test needed a retry.\n')
    expect(readFileSync(paths.output, 'utf8')).toBe('retried=false\n')
    expect(() => readFileSync(paths.summary, 'utf8')).toThrow()
  })

  it('fails without a report', () => {
    const done = runScript([join(tmpdir(), 'no-such-report.json')])
    expect(done.status).toBe(1)
    expect(done.stderr).toContain('No Playwright report at')
  })

  it.each([
    ['is not JSON', 'not json'],
    ['has no suites', '{}'],
  ])('fails on a report that %s', (_name, text) => {
    expect(runScript([workspace(text).reportPath]).status).toBe(1)
  })
})
