/**
 * Full-width/CJK punctuation that delimits detected paths and URLs exactly where the ASCII
 * equivalents already do. CJK letters are not listed: they stay valid path characters.
 * Every character here is literal inside a regex character class.
 */
export const CJK_LINK_BOUNDARY_PUNCTUATION = '（）［］【】「」『』《》〈〉｛｝，、。：；！？“”‘’…'

/** Full-width prose punctuation trimmed from the end of a plain path or URL. */
export const CJK_LINK_TRAILING_PUNCTUATION = '。，、；：！？）］」』】》〉｝”’…'

const cjkLinkBoundaryPattern = new RegExp(`[${CJK_LINK_BOUNDARY_PUNCTUATION}]`, 'u')

/** Decline prose-swallowing web autolinks, without normalizing explicit OSC 8 destinations. */
export function shouldRejectTerminalOscLink(uri: string): boolean {
  return /^https?:/i.test(uri) && cjkLinkBoundaryPattern.test(uri)
}
