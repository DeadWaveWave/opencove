import { stripVTControlCharacters } from 'node:util'
import { collectCases } from './e2e-report.mjs'

// Playwright colours parts of its messages; the report keeps the escape codes. Only the first line
// is kept: the rest of a message is a source snippet and a stack.
function firstErrorLine(result) {
  const message = result.errors?.[0]?.message ?? result.error?.message
  if (typeof message !== 'string') {
    return null
  }
  const line = stripVTControlCharacters(message)
    .split('\n')
    .find(candidate => candidate.trim())
  return line ? line.trim() : null
}

/**
 * The tests of a Playwright JSON report that passed only on a retry (status `flaky`). Each comes
 * with what went wrong in every attempt that did not end as expected: the first line of its first
 * error, or its status when it has none.
 */
export function collectRetriedTests(report) {
  const retried = []
  for (const testCase of collectCases(report, { allowErrors: true, mergeRepeats: true })) {
    for (const test of testCase.spec.tests) {
      if (test.status !== 'flaky') {
        continue
      }
      const expected = test.expectedStatus ?? 'passed'
      const attempts = (test.results ?? []).filter(result => result.status !== expected)
      retried.push({
        id: testCase.id,
        problems: attempts.length
          ? attempts.map(result => firstErrorLine(result) ?? `status ${result.status}`)
          : ['the report lists no failed attempt for it'],
      })
    }
  }
  return retried
}
