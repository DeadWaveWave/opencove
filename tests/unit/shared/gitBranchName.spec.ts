// @vitest-environment node
import { expect, it } from 'vitest'
import { branchNameProblem } from '../../../src/shared/utils/gitBranchName'

it.each([
  ['', 'empty'],
  ['   ', 'empty'],
  ['@', 'atSymbol'],
  ['feature..login', 'doubleDot'],
  ['feature@{1}', 'atBrace'],
  ['feature login', 'unsupportedCharacters'],
  ['feature~1', 'unsupportedCharacters'],
  ['feature\u0007', 'unsupportedCharacters'],
  ['/feature', 'slashBoundary'],
  ['feature/', 'slashBoundary'],
  ['feature//login', 'consecutiveSlash'],
  ['feature.', 'trailingDot'],
  ['feature/.login', 'leadingDotSegment'],
  ['feature/login.lock', 'trailingLock'],
] as const)('refuses %j as %s, the rules the app checks before renaming', (name, problem) => {
  expect(branchNameProblem(name)).toBe(problem)
})

it.each(['main', 'feature/login', 'fix-123', '  review  '])('accepts %j', name => {
  expect(branchNameProblem(name)).toBeNull()
})
