import { describe, expect, it } from 'vitest'
import {
  CHANGELOG_PLACEHOLDER,
  readReleaseSection,
  updateChangelog,
} from '../../../scripts/lib/release-changelog.mjs'

const header = [
  '# Changelog',
  '',
  'All notable changes to **OpenCove** will be documented in this file.',
  '',
].join('\n')

const olderReleases = [
  '## [0.5.0] - 2026-11-12',
  '',
  'OpenCove 0.5.0 summary.',
  '',
  '### Fixed',
  '',
  '- Older fix. (#1)',
  '',
  '---',
  '',
  '## [0.4.0] - 2026-10-12',
  '',
  '- Oldest entry.',
  '',
].join('\n')

const release = { version: '0.5.1', date: '2026-12-01', includeHighlights: false }

describe('updateChangelog', () => {
  it('turns the Unreleased entries into the new version and leaves Unreleased empty', () => {
    const changelog = [
      header,
      '## [Unreleased]',
      '',
      '### Fixed',
      '',
      '- Pending fix. (#2)',
      '',
      olderReleases,
    ].join('\n')

    expect(updateChangelog(changelog, release)).toBe(
      [
        header,
        '## [Unreleased]',
        '',
        '## [0.5.1] - 2026-12-01',
        '',
        `OpenCove 0.5.1 ${CHANGELOG_PLACEHOLDER}: summarize this release in one sentence.`,
        '',
        '### Fixed',
        '',
        '- Pending fix. (#2)',
        '',
        olderReleases,
      ].join('\n'),
    )
  })

  it('ignores a --- separator that ends an older release', () => {
    const changelog = [header, '## [Unreleased]', '', '- Pending. (#2)', '', olderReleases].join(
      '\n',
    )

    const next = updateChangelog(changelog, release)

    expect(next.indexOf('## [0.5.1] - 2026-12-01')).toBeLessThan(next.indexOf('## [0.5.0]'))
    expect(next.indexOf('- Pending. (#2)')).toBeLessThan(next.indexOf('## [0.5.0]'))
    expect(next.slice(next.indexOf('## [0.5.0]'))).toBe(olderReleases)
  })

  it('adds a placeholder skeleton when nothing is unreleased', () => {
    const changelog = [header, '## [Unreleased]', '', olderReleases].join('\n')

    const section = readReleaseSection(updateChangelog(changelog, release), '0.5.1')

    expect(section).toBe(
      [
        '## [0.5.1] - 2026-12-01',
        '',
        `OpenCove 0.5.1 ${CHANGELOG_PLACEHOLDER}: summarize this release in one sentence.`,
        '',
        '### Added',
        '',
        `- ${CHANGELOG_PLACEHOLDER}`,
        '',
        '### Changed',
        '',
        `- ${CHANGELOG_PLACEHOLDER}`,
        '',
        '### Fixed',
        '',
        `- ${CHANGELOG_PLACEHOLDER}`,
        '',
        '',
      ].join('\n'),
    )
  })

  it('adds a Highlights placeholder for a minor or major release', () => {
    const changelog = [header, '## [Unreleased]', '', '- Pending. (#2)', '', olderReleases].join(
      '\n',
    )

    const section = readReleaseSection(
      updateChangelog(changelog, { version: '0.6.0', date: '2026-12-01', includeHighlights: true }),
      '0.6.0',
    )

    expect(section).toContain(`### ✨ Highlights\n\n- ${CHANGELOG_PLACEHOLDER}\n\n- Pending. (#2)`)
  })

  it('leaves a changelog that already has the version unchanged, whatever its date', () => {
    const changelog = [
      header,
      '## [Unreleased]',
      '',
      '## [0.5.1] - 2026-11-30',
      '',
      '- Released. (#2)',
      '',
      olderReleases,
    ].join('\n')

    expect(updateChangelog(changelog, release)).toBe(changelog)
  })

  it('refuses a changelog without an Unreleased section', () => {
    expect(() => updateChangelog([header, olderReleases].join('\n'), release)).toThrow(
      /## \[Unreleased\]/,
    )
  })
})

describe('readReleaseSection', () => {
  it('returns one version section up to the next version heading', () => {
    expect(readReleaseSection(olderReleases, '0.5.0')).toBe(
      [
        '## [0.5.0] - 2026-11-12',
        '',
        'OpenCove 0.5.0 summary.',
        '',
        '### Fixed',
        '',
        '- Older fix. (#1)',
        '',
        '---',
        '',
        '',
      ].join('\n'),
    )
    expect(readReleaseSection(olderReleases, '9.9.9')).toBeNull()
  })
})
