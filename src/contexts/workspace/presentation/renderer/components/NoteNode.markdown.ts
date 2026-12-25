const WINDOWS_RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  'com1',
  'com2',
  'com3',
  'com4',
  'com5',
  'com6',
  'com7',
  'com8',
  'com9',
  'lpt1',
  'lpt2',
  'lpt3',
  'lpt4',
  'lpt5',
  'lpt6',
  'lpt7',
  'lpt8',
  'lpt9',
])

export function normalizeMarkdownFileName(input: string): string | null {
  const stem = input
    .trim()
    .replace(/[<>:"/\\|?*]/g, '-')
    .replaceAll(/./g, character => (character.charCodeAt(0) < 32 ? '-' : character))
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')

  if (!stem) {
    return null
  }

  const withExtension = /\.md$/i.test(stem) ? stem : `${stem}.md`
  const baseName = withExtension.replace(/\.md$/i, '').toLowerCase()
  if (WINDOWS_RESERVED_NAMES.has(baseName)) {
    return `note-${withExtension}`
  }

  return withExtension
}

const MARKDOWN_BLOCK = /^\s*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|```|~~~|\|.*\||(?:[-*_]\s*){3,}$)/m
const MARKDOWN_INLINE = /\*\*|__|~~|`|\[[^\]]*\]\(|https?:\/\/|(?:^|\s)[*_]\S[^\n]*[*_]/

/** Plain words need no reading view: they already look the way they read. */
export function hasMarkdownSyntax(text: string): boolean {
  return MARKDOWN_BLOCK.test(text) || MARKDOWN_INLINE.test(text)
}

/** Ticks or unticks the task whose list item starts at `offset`. */
export function toggleMarkdownTask(text: string, offset: number): string {
  const item = text
    .slice(offset)
    .replace(/\[([ xX])\]/, (_, mark: string) => (mark === ' ' ? '[x]' : '[ ]'))
  return text.slice(0, offset) + item
}
