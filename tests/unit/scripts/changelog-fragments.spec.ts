// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  mergeFragmentsIntoUnreleased,
  parseChangelogFragment,
  pullRequestNumberOf,
  readChangelogFragments,
  unnumberedFragments,
  withPullRequestNumber,
} from '../../../scripts/lib/changelog-fragments.mjs'
import { readReleaseSection, updateChangelog } from '../../../scripts/lib/release-changelog.mjs'

const repositoryRoot = resolve(import.meta.dirname, '../../..')
const roots: string[] = []

function repositoryWith(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'opencove-changelog-'))
  roots.push(root)
  mkdirSync(join(root, 'changelog.d'))
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, 'changelog.d', name), text)
  }
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('parseChangelogFragment', () => {
  it('reads entries by category and keeps indented continuation lines', () => {
    expect(
      parseChangelogFragment(
        '### Added\n\n- Canvas: one.\n  More on one.\n- Canvas: two.\n\n### Fixed\n\n- CLI: three.\n',
        'a.md',
      ),
    ).toEqual([
      { category: 'Added', entries: ['- Canvas: one.\n  More on one.', '- Canvas: two.'] },
      { category: 'Fixed', entries: ['- CLI: three.'] },
    ])
  })

  it.each([
    ['text before a heading', 'Canvas: one.\n', 'a.md:1'],
    ['an entry before a heading', '- Canvas: one.\n', 'a.md:1'],
    ['a paragraph after an entry', '### Fixed\n\n- One.\n\nLost text.\n', 'a.md:5'],
    ['an unknown category', '### Bugs\n\n- One.\n', 'unknown category "Bugs"'],
    ['a repeated category', '### Fixed\n\n- One.\n\n### Fixed\n\n- Two.\n', 'appears twice'],
    ['a category without an entry', '### Added\n\n### Fixed\n\n- One.\n', '"Added" has no entry'],
    ['an empty file', '\n', 'no changelog entry'],
  ])('refuses %s, so no line can be lost', (_name, text, message) => {
    expect(() => parseChangelogFragment(text, 'a.md')).toThrow(message)
  })
})

describe('pull request numbers', () => {
  it('come from the end of a squash subject', () => {
    expect(pullRequestNumberOf('fix(canvas): keep #12 open (#34)')).toBe(34)
    expect(pullRequestNumberOf('fix(canvas): keep (#12) open')).toBeNull()
    expect(pullRequestNumberOf('')).toBeNull()
  })

  it('are added once, and never over a number the author wrote', () => {
    expect(withPullRequestNumber('- One.', 34)).toBe('- One. (#34)')
    expect(withPullRequestNumber('- One. (#12)', 34)).toBe('- One. (#12)')
    expect(withPullRequestNumber('- One. (#12, #13)', 34)).toBe('- One. (#12, #13)')
    expect(withPullRequestNumber('- One.', null)).toBe('- One.')
  })

  it('are asked for by hand only when an entry has none', () => {
    const root = repositoryWith({
      'all-named.md': '### Fixed\n\n- Canvas: one. (#12)\n- Canvas: two. (#13)\n',
      'one-missing.md': '### Fixed\n\n- Canvas: one. (#12)\n\n### Added\n\n- Canvas: two.\n',
    })
    const read = (subject: string) =>
      unnumberedFragments(readChangelogFragments(root, { subjectOf: () => subject }))
    expect(read('docs: entries')).toEqual(['changelog.d/one-missing.md'])
    expect(read('docs: entries (#34)')).toEqual([])
  })

  it('are read from the commit that added the fragment, not the last one that edited it', () => {
    const root = repositoryWith({ 'pan-speed.md': '### Fixed\n\n- Canvas: one.\n' })
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], {
        cwd: root,
      })
    git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', 'fix(canvas): one (#34)')
    writeFileSync(join(root, 'changelog.d/pan-speed.md'), '### Fixed\n\n- Canvas: one, again.\n')
    git('commit', '-qam', 'docs: wording (#35)')

    expect(readChangelogFragments(root)).toEqual([
      {
        file: 'changelog.d/pan-speed.md',
        number: 34,
        sections: [{ category: 'Fixed', entries: ['- Canvas: one, again. (#34)'] }],
      },
    ])
  })
})

describe('readChangelogFragments', () => {
  it('skips the README, orders by name and refuses a name that is not a slug', () => {
    const subjectOf = () => 'fix: x (#1)'
    const entry = '### Fixed\n\n- One.\n'
    const root = repositoryWith({ 'b.md': entry, 'a-1.md': entry, 'README.md': 'How to.' })
    expect(readChangelogFragments(root, { subjectOf }).map(({ file }) => file)).toEqual([
      'changelog.d/a-1.md',
      'changelog.d/b.md',
    ])

    const bad = repositoryWith({ 'Some Note.txt': entry })
    expect(() => readChangelogFragments(bad, { subjectOf })).toThrow('changelog.d/Some Note.txt')
  })

  it('returns nothing when the folder does not exist', () => {
    const root = repositoryWith({})
    rmSync(join(root, 'changelog.d'), { recursive: true })
    expect(readChangelogFragments(root)).toEqual([])
  })

  it('parses every fragment of this repository', () => {
    const subjectOf = () => ''
    expect(() => readChangelogFragments(repositoryRoot, { subjectOf })).not.toThrow()
  })
})

describe('mergeFragmentsIntoUnreleased', () => {
  const fragment = (category: string, ...entries: string[]) => ({
    file: 'changelog.d/x.md',
    number: null,
    sections: [{ category, entries }],
  })

  it('joins existing categories and puts a new one in Keep a Changelog order', () => {
    expect(
      mergeFragmentsIntoUnreleased('\n### Added\n\n- A.\n\n### Fixed\n\n- F.\n', [
        fragment('Fixed', '- F2.'),
        fragment('Changed', '- C.'),
        fragment('Security', '- S.'),
      ]),
    ).toBe(
      '### Added\n\n- A.\n\n### Changed\n\n- C.\n\n### Fixed\n\n- F.\n- F2.\n\n### Security\n\n- S.',
    )
  })

  it('keeps text without a category first and leaves the body alone without fragments', () => {
    expect(mergeFragmentsIntoUnreleased('- Loose.\n', [fragment('Fixed', '- F.')])).toBe(
      '- Loose.\n\n### Fixed\n\n- F.',
    )
    expect(mergeFragmentsIntoUnreleased('\n### Fixed\n\n- F.\n', [])).toBe('### Fixed\n\n- F.')
    expect(mergeFragmentsIntoUnreleased('\n\n', [])).toBe('')
  })
})

it('moves fragments into the released section and leaves Unreleased empty', () => {
  const changelog =
    '# Changelog\n\n## [Unreleased]\n\n### Fixed\n\n- F. (#1)\n\n## [0.5.0] - 2026-11-12\n\n- Old.\n'
  const next = updateChangelog(changelog, {
    version: '0.5.1',
    date: '2026-12-01',
    includeHighlights: false,
    fragments: [
      {
        file: 'changelog.d/x.md',
        number: 2,
        sections: [{ category: 'Fixed', entries: ['- G. (#2)'] }],
      },
    ],
  })

  expect(readReleaseSection(next, '0.5.1')).toContain('### Fixed\n\n- F. (#1)\n- G. (#2)\n')
  expect(next).toContain('## [Unreleased]\n\n## [0.5.1]')
})
