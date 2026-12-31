import { mergeFragmentsIntoUnreleased } from './changelog-fragments.mjs'

/** Marks text a release must replace before it ships; `stable-release-notes.spec.ts` rejects it. */
export const CHANGELOG_PLACEHOLDER = 'TBD'

const UNRELEASED_HEADING = /^## \[Unreleased\][ \t]*$/m
const ANY_VERSION_HEADING = /^## \[/m

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function versionHeadingPattern(version) {
  return new RegExp(`^## \\[${escapeRegExp(version)}\\]`, 'm')
}

function indexOfNextVersionHeading(changelog, fromIndex) {
  const match = ANY_VERSION_HEADING.exec(changelog.slice(fromIndex))
  return match ? fromIndex + match.index : changelog.length
}

/** The `## [<version>]` section, from its heading up to the next version heading, or null. */
export function readReleaseSection(changelog, version) {
  const match = versionHeadingPattern(version).exec(changelog)
  if (!match) {
    return null
  }

  const start = match.index
  const end = indexOfNextVersionHeading(changelog, start + match[0].length)
  return changelog.slice(start, end)
}

/**
 * Cuts a release the Keep a Changelog way: the entries collected under `## [Unreleased]`, together
 * with the `changelog.d/` fragments, become the new version's section, and an empty
 * `## [Unreleased]` stays above it. When nothing is unreleased, the section gets an Added / Changed /
 * Fixed skeleton. Every template line carries CHANGELOG_PLACEHOLDER. A changelog that already has
 * the version is returned unchanged.
 */
export function updateChangelog(changelog, { version, date, includeHighlights, fragments = [] }) {
  if (versionHeadingPattern(version).test(changelog)) {
    return changelog
  }

  const unreleased = UNRELEASED_HEADING.exec(changelog)
  if (!unreleased) {
    throw new Error('CHANGELOG.md has no `## [Unreleased]` section to release.')
  }

  const headingEnd = unreleased.index + unreleased[0].length
  const nextHeading = indexOfNextVersionHeading(changelog, headingEnd)
  const pendingEntries = mergeFragmentsIntoUnreleased(
    changelog.slice(headingEnd, nextHeading),
    fragments,
  )
  const placeholderItem = `- ${CHANGELOG_PLACEHOLDER}`

  const blocks = [
    `## [${version}] - ${date}`,
    `OpenCove ${version} ${CHANGELOG_PLACEHOLDER}: summarize this release in one sentence.`,
  ]
  if (includeHighlights) {
    blocks.push(`### ✨ Highlights\n\n${placeholderItem}`)
  }
  if (pendingEntries.length > 0) {
    blocks.push(pendingEntries)
  } else {
    blocks.push(
      `### Added\n\n${placeholderItem}`,
      `### Changed\n\n${placeholderItem}`,
      `### Fixed\n\n${placeholderItem}`,
    )
  }

  const rest = changelog.slice(nextHeading)
  const section = `${blocks.join('\n\n')}\n${rest.length > 0 ? '\n' : ''}`
  return `${changelog.slice(0, headingEnd)}\n\n${section}${rest}`
}
