import type React from 'react'
import type { LabelColor } from '@shared/types/labelColor'
import type { KeyChordDescription } from '@contexts/settings/domain/keybindings'
import type { StatusPillTone } from '@app/renderer/components/ui/StatusPill'

export type CommandCenterItem = {
  id: string
  title: string
  keywords?: string
  icon: React.JSX.Element
  labelColor?: LabelColor | null
  remoteLabel?: string
  isCurrent?: boolean
  showCurrentMarker?: boolean
  /** Said quietly after the title, such as where an agent works. */
  subtitle?: string
  /** Trailing text, such as the Space a window lives in. */
  trailing?: string
  /** An agent's state, in place of the trailing text. */
  status?: { tone: StatusPillTone; label: string }
  shortcut?: KeyChordDescription | null
  onSelect: () => void
}

export type CommandCenterSection = {
  id: string
  label: string
  items: CommandCenterItem[]
  /** Comes before sections that match no better, as "Needs you" does. */
  pinned?: boolean
  /**
   * How many items show before anything is typed: a canvas full of windows must not push the
   * commands out of sight. Typing searches all of them.
   */
  browseLimit?: number
  /** How many the limit leaves out. */
  hiddenCount?: number
}

/** Full-width letters and digits, as an input method may leave them, are the letters they stand for. */
const fold = (value: string): string => value.normalize('NFKC').toLowerCase()

/** A name is the same name without its spaces: "Release0.8" is "Release 0.8". */
const squeeze = (value: string): string => value.replace(/\s+/g, '')

export function normalizeQuery(value: string): string {
  return fold(value).trim()
}

/** How well the letters of `query` follow each other in `candidate`; null when one is missing. */
function fuzzyScore(candidate: string, query: string): number | null {
  let lastIndex = -1
  let score = 0
  for (const needleChar of query) {
    const nextIndex = candidate.indexOf(needleChar, lastIndex + 1)
    if (nextIndex === -1) {
      return null
    }
    const gap = nextIndex - lastIndex - 1
    score += gap === 0 ? 15 : Math.max(2, 12 - gap)
    lastIndex = nextIndex
  }
  return score
}

/** What a result matched by, weakest first: a name you typed beats what is only said about it. */
const MATCH = { letters: 0, context: 1, title: 2, titleStart: 3, wholeTitle: 4 } as const

type Match = { quality: number; score: number }

function matchItem(item: CommandCenterItem, query: string): Match | null {
  const title = fold(item.title)
  const everything = fold([item.title, item.subtitle, item.keywords].filter(Boolean).join(' '))
  const words = query.split(/\s+/)
  // In any order, and from any of them, as in a project's name and its agent's.
  const saysEveryWord = words.every(word => everything.includes(word))
  const name = squeeze(title)
  const typed = squeeze(query)
  const letters = fuzzyScore(everything, typed)
  if (letters === null && !saysEveryWord) {
    return null
  }
  const score = letters ?? 0
  // Over a space a Latin match has to start a word: "sec" is not in "Release checks".
  const inName = /^[a-z]/.test(typed)
    ? title.split(/\s+/).some((_, i, parts) => parts.slice(i).join('').startsWith(typed))
    : name.includes(typed)
  if (inName || words.every(word => title.includes(word))) {
    const quality =
      name === typed ? MATCH.wholeTitle : name.startsWith(typed) ? MATCH.titleStart : MATCH.title
    return { quality, score }
  }
  return { quality: saysEveryWord ? MATCH.context : MATCH.letters, score }
}

type RankedItem = Match & { item: CommandCenterItem }

const compareMatches = (left: Match, right: Match): number =>
  right.quality - left.quality || right.score - left.score

function filterAndRank(items: CommandCenterItem[], query: string): RankedItem[] {
  return items
    .flatMap(item => {
      const match = matchItem(item, query)
      return match ? [{ item, ...match }] : []
    })
    .sort(compareMatches)
}

/**
 * Without a query sections keep their authored order. While searching they follow their best match,
 * so typing a Space's name leads with Spaces; a pinned section leads those it matches as well as.
 */
export function rankCommandSections(
  sections: CommandCenterSection[],
  query: string,
): CommandCenterSection[] {
  const normalizedQuery = normalizeQuery(query)
  if (!normalizedQuery) {
    return sections
      .filter(section => section.items.length > 0)
      .map(section => {
        const limit = section.browseLimit
        return limit !== undefined && section.items.length > limit
          ? {
              ...section,
              items: section.items.slice(0, limit),
              hiddenCount: section.items.length - limit,
            }
          : section
      })
  }
  const ranked = sections
    .map(section => ({ section, ranked: filterAndRank(section.items, normalizedQuery) }))
    .filter(entry => entry.ranked.length > 0)
  return ranked
    .toSorted((left, right) => {
      const [a, b] = [left.ranked[0]!, right.ranked[0]!]
      return (
        b.quality - a.quality ||
        Number(right.section.pinned ?? false) - Number(left.section.pinned ?? false) ||
        b.score - a.score
      )
    })
    .map(entry => ({ ...entry.section, items: entry.ranked.map(item => item.item) }))
}
