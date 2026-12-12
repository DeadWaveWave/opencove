// @vitest-environment node
import { expect, it } from 'vitest'
import { branchNameProblem, branchNameRefusal } from '../../../src/shared/utils/gitBranchName'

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

it.each([
  ['feature..login', 'Branch name cannot contain "..".'],
  ['-fix', 'Branch name cannot start with "-".'],
])('words the refusal of %j for a caller who typed it', (name, message) => {
  expect(branchNameRefusal(name)).toBe(message)
})

it.each(['feature/login', 'feature/-fix', 'fix-123'])('has no refusal for %j', name => {
  expect(branchNameRefusal(name)).toBeNull()
})
