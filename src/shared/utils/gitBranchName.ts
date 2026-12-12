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
