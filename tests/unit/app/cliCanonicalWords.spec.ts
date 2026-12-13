// @vitest-environment node
/**
 * Canonical words: an option value that would read as an option on its own is joined to its
 * option (`--title=--dry-run`); every other word stays as typed. Once words are canonical, a word
 * before `--` that starts with `--` is always an option, so the word editors add, drop and read
 * flags without touching a value.
 */
import { describe, expect, it } from 'vitest'
import { commands } from '../../../src/app/cli/commands'
import { canonicalWords, globals, parse } from '../../../src/app/cli/core/args'
import { canonicalLine, printedCommand } from '../../../src/app/cli/core/previewNext'
import { run } from '../../../src/app/cli/core/run'
import { renderNextIn } from '../../../src/app/cli/core/shellFlavour'
import { commandLine } from '../../../src/app/cli/core/shellWord'
import {
  flagValue,
  optionWord,
  previewWords,
  readsAsOption,
  setOption,
} from '../../../src/app/cli/core/wordEdits'
import { decodeShellWords, renderShellCommand } from '../../../src/shared/utils/shellCommand'
import { identityFixture } from './cliIdentity.helpers'

const nodeDelete = commands.find(c => c.path.join(' ') === 'node delete')!
const specs = { ...globals, ...nodeDelete.options }
const canonical = (argv: readonly string[]) => canonicalWords(argv, specs, nodeDelete)
const values = (argv: readonly string[]) =>
  parse([...argv], specs, [...nodeDelete.path], nodeDelete, {}).values as Record<string, unknown>
const loose = commandLine('opencove', 'node', 'delete', '--title', '--dry-run', '--all')
const canonicalOf = (line: string) => canonicalLine(line, commands)

describe('readsAsOption and optionWord', () => {
  it.each([
    ['-x', true],
    ['--dry-run', true],
    ['--', true],
    ['-', false],
    ['x', false],
    ['', false],
  ])('%j reads as an option: %s', (value, reads) => {
    expect(readsAsOption(value)).toBe(reads)
    expect(optionWord('title', value)).toEqual(reads ? [`--title=${value}`] : ['--title', value])
  })
})

describe('canonicalWords', () => {
  it.each([
    [['--title', '--dry-run'], ['--title=--dry-run']],
    [
      ['--title', '-x', '--all'],
      ['--title=-x', '--all'],
    ],
    [['--title=--x'], ['--title=--x']],
    [
      ['--dry-run', 'false'],
      ['--dry-run', 'false'],
    ],
    [['--dry-run=false'], ['--dry-run=false']],
    [['--no-dry-run'], ['--no-dry-run']],
    [
      ['--title', '-'],
      ['--title', '-'],
    ],
    [
      ['--title', 'plain', '--space', 'Main'],
      ['--title', 'plain', '--space', 'Main'],
    ],
    [
      ['--node', 'n', '--', '--title', '--dry-run'],
      ['--node', 'n', '--', '--title', '--dry-run'],
    ],
  ])('%j becomes %j', (argv, expected) => {
    expect(canonical(argv)).toEqual(expected)
  })

  it.each([
    [['--title', '--dry-run', '--kind', 'note']],
    [['--title', '-x', '--dry-run', 'false']],
    [['--title', '--', '--all']],
    [['--title=--all', '--no-dry-run']],
    [['--space', '-x', '--', '-y']],
    [['--title', '-']],
  ])('is idempotent over %j', argv => {
    const once = canonical(argv)
    expect(canonical(once)).toEqual(once)
  })
})

describe('canonical words parse as the caller wrote them', () => {
  it.each(['--dry-run', '-x', '--all', '--kind=task', '--', 'a b', "it's"])('title %j', title => {
    const original = ['--title', title, '--kind', 'note']
    const words = canonical(original)
    const read = values(original)
    expect([read.title].flat()).toEqual([title])
    expect(values(words)).toEqual(read)
    const preview = previewWords(words)
    expect(values(preview)).toEqual({ ...read, 'dry-run': true })
    expect(values(preview).title).toEqual(read.title)
  })
})

describe('previewWords', () => {
  it.each([
    [
      ['--node', 'n', '--dry-run', 'false'],
      ['--node', 'n', '--dry-run'],
    ],
    [
      ['--node', 'n', '--dry-run=false'],
      ['--node', 'n', '--dry-run'],
    ],
    [
      ['--no-dry-run', '--node', 'n'],
      ['--node', 'n', '--dry-run'],
    ],
    [
      ['--dry-run', '--node', 'n', '--dry-run'],
      ['--node', 'n', '--dry-run'],
    ],
    [
      ['--dry-run', 'true', '--node', 'n'],
      ['--node', 'n', '--dry-run'],
    ],
    [
      ['--node', 'n', '--', '--dry-run'],
      ['--node', 'n', '--dry-run', '--', '--dry-run'],
    ],
    [['--title=--dry-run'], ['--title=--dry-run', '--dry-run']],
  ])('%j becomes %j', (words, expected) => {
    const preview = previewWords(words)
    expect(preview).toEqual(expected)
    const end = preview.indexOf('--')
    const options = end === -1 ? preview : preview.slice(0, end)
    expect(options.filter(word => word === '--dry-run')).toHaveLength(1)
    expect(options).not.toContain('false')
  })

  it.each([[['--dry-run', '--node', 'n']], [['--node', 'n', '--dry-run', '--title', 'x']]])(
    'returns %j in the same order',
    words => {
      expect(previewWords(words)).toEqual(words)
    },
  )
})

describe('flagValue', () => {
  it.each([
    [[], undefined],
    [['--title=--dry-run'], undefined],
    [['--node', 'n', '--', '--dry-run'], undefined],
    [['--dry-run'], true],
    [['--dry-run=true'], true],
    [['--dry-run', 'true'], true],
    [['--dry-run', '--node', 'n'], true],
    [['--dry-run', 'false'], false],
    [['--dry-run=false'], false],
    [['--no-dry-run'], false],
    [['--dry-run', '--no-dry-run'], false],
  ])('%j reads %s', (words, value) => {
    expect(flagValue(words, 'dry-run')).toBe(value)
  })
})

describe('setOption', () => {
  const edited = (
    words: string[],
    option: string,
    value: string | null,
    isFlag = false,
  ): string[] => {
    const copy = [...words]
    setOption(copy, option, value, isFlag)
    return copy
  }

  it.each([
    {
      words: ['--space', 'A', '--node', 'n', '--space=B'],
      value: 'C',
      expected: ['--space', 'C', '--node', 'n'],
    },
    { words: ['--space=A', '--node', 'n'], value: 'C', expected: ['--space=C', '--node', 'n'] },
    { words: ['--space', 'A', '--space=B'], value: null, expected: [] },
    { words: ['--node', 'n'], value: 'C', expected: ['--node', 'n', '--space', 'C'] },
    { words: ['--node', 'n'], value: '-x', expected: ['--node', 'n', '--space=-x'] },
    { words: ['--space', 'A'], value: '-x', expected: ['--space=-x'] },
    {
      words: ['--node', 'n', '--', '--space', 'A'],
      value: 'C',
      expected: ['--node', 'n', '--space', 'C', '--', '--space', 'A'],
    },
    {
      words: ['--space', 'A', '--', '--space', 'B'],
      value: null,
      expected: ['--', '--space', 'B'],
    },
  ])('--space $words to $value', ({ words, value, expected }) => {
    expect(edited(words, 'space', value)).toEqual(expected)
  })

  it.each([
    [['--all', '--node', 'n']],
    [['--all', 'false', '--node', 'n']],
    [['--all=true', '--node', 'n']],
    [['--no-all', '--node', 'n']],
    [['--all', '--no-all', '--node', 'n']],
  ])('drops every spelling of a flag in %j', words => {
    expect(edited(words, 'all', null, true)).toEqual(['--node', 'n'])
  })

  it('leaves a flag word after `--` alone', () => {
    expect(edited(['--all', '--', '--all'], 'all', null, true)).toEqual(['--', '--all'])
  })
})

describe('printedCommand and canonicalLine', () => {
  it('reads a line whose value reads as an option with the command’s own options', () => {
    const printed = printedCommand(loose, commands)
    expect(printed?.command).toBe(nodeDelete)
    expect(printed?.words).toEqual(['node', 'delete', '--title=--dry-run', '--all'])
  })

  it('respells such a line', () => {
    expect(decodeShellWords(canonicalOf(loose))).toEqual([
      'opencove',
      'node',
      'delete',
      '--title=--dry-run',
      '--all',
    ])
  })

  it.each([
    'git status --short',
    'opencove node delete --title=--dry-run --all',
    commandLine('opencove', 'node', 'delete', '--title', 'plain', '--all'),
    'opencove node delete --title $(whoami) --all',
    'opencove nowhere --title --dry-run',
  ])('returns %j unchanged', line => {
    expect(canonicalOf(line)).toBe(line)
  })
})

describe('renderNextIn', () => {
  const tidy = commandLine('opencove', 'tree')

  it('respells every command under a `next` key at any depth', () => {
    const value = {
      next: loose,
      error: { next: [tidy, loose, 'not a command'], details: { next: [loose] } },
      rows: [{ next: [loose] }],
      label: loose,
    }
    const rendered = renderNextIn(value, 'posix', canonicalOf)
    const fixed = canonicalOf(loose)
    expect(rendered).toEqual({
      next: fixed,
      error: { next: [tidy, fixed, 'not a command'], details: { next: [fixed] } },
      rows: [{ next: [fixed] }],
      label: loose,
    })
    expect(value.next).toBe(loose)
  })

  it('returns the same object when nothing changes', () => {
    const value = { next: [tidy], nested: { next: [tidy] }, list: [{ next: tidy }] }
    expect(renderNextIn(value, 'posix', canonicalOf)).toBe(value)
    expect(renderNextIn({ next: [loose] }, 'posix')).toEqual({ next: [loose] })
  })

  it('respells first, then renders for PowerShell', () => {
    const rendered = renderNextIn({ next: [loose, tidy] }, 'powershell', canonicalOf)
    expect(rendered.next).toEqual([
      renderShellCommand(canonicalOf(loose), 'powershell'),
      renderShellCommand(tidy, 'powershell'),
    ])
  })
})

describe('a printed next through the CLI', () => {
  it('joins a value that reads as an option even when the answer builds it as two words', async () => {
    const f = identityFixture()
    expect(await run(['node', 'move', '--node', '-x', '--space', '-x'], f.io)).toBe(2)
    const next: string[] = f.error().next
    expect(next.length).toBeGreaterThan(0)
    const words = decodeShellWords(next[0])!
    expect(words).toContain('--to=-x')
    expect(words).toContain('--node=-x')
    expect(words).not.toContain('-x')
  })
})
