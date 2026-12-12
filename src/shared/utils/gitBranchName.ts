/** Why a branch name is refused before Git is asked; the keys name the app's messages. */
export type BranchNameProblem =
  | 'empty'
  | 'atSymbol'
  | 'doubleDot'
  | 'atBrace'
  | 'unsupportedCharacters'
  | 'slashBoundary'
  | 'consecutiveSlash'
  | 'trailingDot'
  | 'emptySegment'
  | 'leadingDotSegment'
  | 'trailingLock'

const DISALLOWED_BRANCH_CHARACTERS = [' ', '~', '^', ':', '?', '*', '[', '\\']

function hasAsciiControlCharacter(value: string): boolean {
  return [...value].some(character => {
    const code = character.charCodeAt(0)
    return code < 0x20 || code === 0x7f
  })
}

/**
 * The branch-name rules OpenCove checks before it asks Git to rename or create a branch (a subset
 * of `git check-ref-format --branch`; Git still has the last word). The name is trimmed first.
 */
export function branchNameProblem(value: string): BranchNameProblem | null {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    return 'empty'
  }
  if (trimmed === '@') {
    return 'atSymbol'
  }
  if (trimmed.includes('..')) {
    return 'doubleDot'
  }
  if (trimmed.includes('@{')) {
    return 'atBrace'
  }
  if (
    hasAsciiControlCharacter(trimmed) ||
    DISALLOWED_BRANCH_CHARACTERS.some(character => trimmed.includes(character))
  ) {
    return 'unsupportedCharacters'
  }
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) {
    return 'slashBoundary'
  }
  if (trimmed.includes('//')) {
    return 'consecutiveSlash'
  }
  if (trimmed.endsWith('.')) {
    return 'trailingDot'
  }
  const segments = trimmed.split('/')
  if (segments.some(segment => segment.length === 0)) {
    return 'emptySegment'
  }
  if (segments.some(segment => segment.startsWith('.'))) {
    return 'leadingDotSegment'
  }
  if (segments.some(segment => segment.endsWith('.lock'))) {
    return 'trailingLock'
  }
  return null
}

/** The app's wording for each rule (en.worktree.ts, worktree.branchValidation). */
const PROBLEM_MESSAGES: Record<BranchNameProblem, string> = {
  empty: 'Branch name cannot be empty.',
  atSymbol: 'Branch name cannot be "@".',
  doubleDot: 'Branch name cannot contain "..".',
  atBrace: 'Branch name cannot contain "@{".',
  unsupportedCharacters: 'Branch name contains unsupported characters.',
  slashBoundary: 'Branch name cannot start or end with "/".',
  consecutiveSlash: 'Branch name cannot contain consecutive "/".',
  trailingDot: 'Branch name cannot end with ".".',
  emptySegment: 'Branch name cannot contain empty path segments.',
  leadingDotSegment: 'Branch name segments cannot start with ".".',
  trailingLock: 'Branch name segments cannot end with ".lock".',
}

/**
 * Why a branch name a caller typed is refused, in words: the app's rules plus Git's refusal of a
 * leading "-" (which would otherwise read as an option). Null when OpenCove asks Git.
 */
export function branchNameRefusal(value: string): string | null {
  const problem = branchNameProblem(value)
  if (problem) {
    return PROBLEM_MESSAGES[problem]
  }
  return value.trim().startsWith('-') ? 'Branch name cannot start with "-".' : null
}
