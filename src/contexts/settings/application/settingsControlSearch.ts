import type { SettingDescriptor } from '../domain/settingsRegistry.types'

/** Lower-case words of a key, title, section or alias: `terminalFontSize` → terminal, font, size. */
function words(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * How well one query word names a setting: 3 for a whole word of the key, title or an alias, 2 for
 * part of one, 1 for its Settings page, 0 for no match. A plural also matches its singular.
 */
function wordScore(descriptor: SettingDescriptor, word: string): number {
  const named = [descriptor.key, descriptor.title, ...(descriptor.aliases ?? [])]
  const forms = word.length > 3 && word.endsWith('s') ? [word, word.slice(0, -1)] : [word]
  const whole = new Set(named.flatMap(words))
  if (forms.some(form => whole.has(form))) {
    return 3
  }
  const text = named.join(' ').toLowerCase()
  if (forms.some(form => text.includes(form))) {
    return 2
  }
  return forms.some(form => descriptor.section.includes(form)) ? 1 : 0
}

/**
 * The settings that match the most query words, best first. A word that names nothing (such as
 * "bigger" when no alias has it) does not empty the result; ties keep registry order, so the
 * order is stable. `terminal font` puts terminalFontSize first.
 */
export function rankSettings(
  descriptors: readonly SettingDescriptor[],
  search: string,
): SettingDescriptor[] {
  const query = search.toLowerCase().split(/\s+/).filter(Boolean)
  if (query.length === 0) {
    return [...descriptors]
  }
  const scored = descriptors.map((descriptor, index) => {
    const scores = query.map(word => wordScore(descriptor, word))
    return {
      descriptor,
      index,
      matched: scores.filter(score => score > 0).length,
      score: scores.reduce((sum, score) => sum + score, 0),
    }
  })
  const best = Math.max(...scored.map(entry => entry.matched))
  if (best === 0) {
    return []
  }
  return scored
    .filter(entry => entry.matched === best)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map(entry => entry.descriptor)
}
