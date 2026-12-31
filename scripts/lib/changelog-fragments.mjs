// One file per user-visible change in `changelog.d/`, written in the same commit as the code. The
// release script moves the entries under `## [Unreleased]` and deletes the files. A shared
// CHANGELOG.md made concurrent pull requests conflict, and the pull request number in each entry
// forced a second commit and a second CI run; the number now comes from the squash subject.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const CHANGELOG_FRAGMENT_DIR = 'changelog.d'

/** Keep a Changelog categories, in the order a release lists them. */
export const CHANGELOG_CATEGORIES = Object.freeze([
  'Added',
  'Changed',
  'Deprecated',
  'Removed',
  'Fixed',
  'Security',
])

const FRAGMENT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/
const PULL_REQUEST_REFERENCE = /\(#\d+(?:, #\d+)*\)$/

/**
 * The entries of one fragment, by category. A fragment is `### <Category>` headings, each with one
 * or more `- ` entries; an entry may continue on indented lines. Anything else is an error, so a
 * misplaced line cannot be dropped from a release.
 */
export function parseChangelogFragment(text, file) {
  const sections = []
  let entries = null

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const at = `${file}:${index + 1}`
    const heading = /^###\s+(.+?)\s*$/.exec(line)
    if (heading) {
      if (!CHANGELOG_CATEGORIES.includes(heading[1])) {
        throw new Error(
          `${at}: unknown category "${heading[1]}". Use ${CHANGELOG_CATEGORIES.join(', ')}.`,
        )
      }
      if (sections.some(section => section.category === heading[1])) {
        throw new Error(`${at}: category "${heading[1]}" appears twice.`)
      }
      entries = []
      sections.push({ category: heading[1], entries })
    } else if (/^- \S/.test(line) && entries) {
      entries.push(line.trimEnd())
    } else if (/^\s+\S/.test(line) && entries && entries.length > 0) {
      entries[entries.length - 1] += `\n${line.trimEnd()}`
    } else if (line.trim() !== '') {
      throw new Error(
        `${at}: expected a "### <Category>" heading followed by "- " entries, found: ${line.trim()}`,
      )
    }
  }

  const empty = sections.find(section => section.entries.length === 0)
  if (sections.length === 0 || empty) {
    throw new Error(
      empty
        ? `${file}: category "${empty.category}" has no entry.`
        : `${file}: no changelog entry found.`,
    )
  }
  return sections
}

/** Adds `(#N)` to an entry that names no pull request yet. */
export function withPullRequestNumber(entry, number) {
  return number === null || PULL_REQUEST_REFERENCE.test(entry) ? entry : `${entry} (#${number})`
}

/** The number that a squash merge put at the end of the subject, `fix: … (#12)`, or null. */
export function pullRequestNumberOf(subject) {
  const match = /\(#(\d+)\)\s*$/.exec(subject)
  return match ? Number(match[1]) : null
}

function addingCommitSubject(root, file) {
  const subjects = execFileSync(
    'git',
    ['log', '--diff-filter=A', '--format=%s', '--max-count=1', '--', file],
    { cwd: root, encoding: 'utf8' },
  )
  return subjects.split('\n')[0]
}

/** Every fragment of the repository, by file name, with pull request numbers filled in. */
export function readChangelogFragments(root, { subjectOf = addingCommitSubject } = {}) {
  const directory = join(root, CHANGELOG_FRAGMENT_DIR)
  if (!existsSync(directory)) {
    return []
  }

  return readdirSync(directory)
    .filter(name => name !== 'README.md')
    .sort()
    .map(name => {
      const file = `${CHANGELOG_FRAGMENT_DIR}/${name}`
      if (!FRAGMENT_NAME.test(name)) {
        throw new Error(`${file}: name a fragment in lower-case words, like "canvas-pan-speed.md".`)
      }
      const number = pullRequestNumberOf(subjectOf(root, file))
      const sections = parseChangelogFragment(readFileSync(join(directory, name), 'utf8'), file)
      return {
        file,
        number,
        sections: sections.map(({ category, entries }) => ({
          category,
          entries: entries.map(entry => withPullRequestNumber(entry, number)),
        })),
      }
    })
}

/** The files with an entry that still names no pull request, so a person has to add it. */
export function unnumberedFragments(fragments) {
  return fragments
    .filter(({ sections }) =>
      sections.some(({ entries }) => entries.some(entry => !PULL_REQUEST_REFERENCE.test(entry))),
    )
    .map(({ file }) => file)
}

/**
 * The body of the Unreleased section with the fragment entries added. Existing text keeps its place:
 * entries join the block of their category, and a new category goes before the first later one.
 */
export function mergeFragmentsIntoUnreleased(unreleasedBody, fragments) {
  const [preamble, ...rest] = unreleasedBody.trim().split(/^(?=### )/m)
  const blocks = [preamble, ...rest]
    .map(block => block.trim())
    .filter(block => block.length > 0)
    .map(text => ({ category: /^### (.+?)\s*$/m.exec(text.split('\n')[0])?.[1] ?? null, text }))

  for (const category of CHANGELOG_CATEGORIES) {
    const entries = fragments.flatMap(fragment =>
      fragment.sections.filter(section => section.category === category).flatMap(s => s.entries),
    )
    if (entries.length === 0) {
      continue
    }
    const existing = blocks.find(block => block.category === category)
    if (existing) {
      existing.text = `${existing.text}\n${entries.join('\n')}`
      continue
    }
    const rank = CHANGELOG_CATEGORIES.indexOf(category)
    const next = blocks.findIndex(block => CHANGELOG_CATEGORIES.indexOf(block.category) > rank)
    blocks.splice(next === -1 ? blocks.length : next, 0, {
      category,
      text: `### ${category}\n\n${entries.join('\n')}`,
    })
  }

  return blocks.map(block => block.text).join('\n\n')
}
