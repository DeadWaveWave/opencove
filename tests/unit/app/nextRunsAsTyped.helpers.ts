import { expect } from 'vitest'

/** Values a title, key or selector may hold that a shell would otherwise read as syntax. */
export const HOSTILE_VALUES = [
  'x --all --including-self #',
  '$(id)',
  "a'b",
  '"q"',
  'line\nnext',
  '-x',
  'a; touch /tmp/x',
  '`id`',
]

/**
 * POSIX shell words of one command line, as sh would split them (quotes, backslash). Throws on
 * an unquoted operator a pasted line would act on: # at a word start, ; | & newline, $( or `.
 */
export function posixWords(line: string): string[] {
  const words: string[] = []
  let word: string | null = null
  for (let i = 0; i < line.length; i += 1) {
    const c = line[i]
    if (c === "'") {
      const end = line.indexOf("'", i + 1)
      if (end < 0) {
        throw new Error(`unterminated ' in ${line}`)
      }
      word = (word ?? '') + line.slice(i + 1, end)
      i = end
    } else if (c === '"') {
      let text = ''
      for (i += 1; i < line.length && line[i] !== '"'; i += 1) {
        if (line[i] === '\\' && '"\\$`\n'.includes(line[i + 1])) {
          i += 1
        } else if (line[i] === '$' || line[i] === '`') {
          throw new Error(`expansion inside double quotes in ${line}`)
        }
        text += line[i]
      }
      if (i >= line.length) {
        throw new Error(`unterminated " in ${line}`)
      }
      word = (word ?? '') + text
    } else if (c === '\\') {
      word = (word ?? '') + line[i + 1]
      i += 1
    } else if (c === ' ' || c === '\t') {
      if (word !== null) {
        words.push(word)
      }
      word = null
    } else if (';|&\n`'.includes(c) || (c === '$' && line[i + 1] === '(')) {
      throw new Error(`unquoted ${JSON.stringify(c)} in ${line}`)
    } else if (c === '#' && word === null) {
      throw new Error(`unquoted comment in ${line}`)
    } else {
      word = (word ?? '') + c
    }
  }
  if (word !== null) {
    words.push(word)
  }
  return words
}

const POWERSHELL_APOSTROPHE = /['‘’‚‛]/

/**
 * PowerShell words of one command line: `'…'` (an apostrophe doubled), `"…"` without `$` or a
 * backtick, or a bare word of plain characters. Anything else throws: PowerShell would read it.
 */
export function powerShellWords(line: string): string[] {
  const words: string[] = []
  let at = 0
  while (at < line.length) {
    if (line[at] === ' ') {
      at += 1
      continue
    }
    let word = ''
    if (POWERSHELL_APOSTROPHE.test(line[at])) {
      for (at += 1; ; at += 1) {
        if (at >= line.length) {
          throw new Error(`unterminated ' in ${line}`)
        }
        if (POWERSHELL_APOSTROPHE.test(line[at])) {
          if (!POWERSHELL_APOSTROPHE.test(line[at + 1] ?? '')) {
            break
          }
          at += 1
        }
        word += line[at]
      }
      at += 1
    } else if (line[at] === '"') {
      const end = line.indexOf('"', at + 1)
      if (end < 0) {
        throw new Error(`unterminated " in ${line}`)
      }
      word = line.slice(at + 1, end)
      if (/[$`“”„]/.test(word)) {
        throw new Error(`expansion in ${line}`)
      }
      at = end + 1
    } else {
      const end = line.indexOf(' ', at) < 0 ? line.length : line.indexOf(' ', at)
      word = line.slice(at, end)
      if (!/^[A-Za-z0-9_./:=+-]+$/.test(word)) {
        throw new Error(`bare ${word} in ${line}`)
      }
      at = end
    }
    if (at < line.length && line[at] !== ' ') {
      throw new Error(`joined word in ${line}`)
    }
    words.push(word)
  }
  return words
}

/**
 * Every `next` line splits into words with no shell syntax, and `value` is exactly one word, in
 * the slot it was typed for: the value of one of `typedFor`'s options (`--title`), or a positional
 * word ('positional': not the value of an option). `flavour` is the shell the lines were rendered
 * for (OPENCOVE_SHELL).
 */
export function expectNextRunsAsTyped(
  next: unknown,
  value: string,
  flavour: 'posix' | 'powershell' = 'posix',
  typedFor: readonly string[] = ['positional'],
): void {
  expect(Array.isArray(next) && next.length > 0, `next: ${JSON.stringify(next)}`).toBe(true)
  const lines = next as string[]
  const words = lines.map(line => (flavour === 'posix' ? posixWords(line) : powerShellWords(line)))
  const inSlot = (list: readonly string[]) =>
    list.some((word, at) =>
      typedFor.some(slot =>
        slot === 'positional'
          ? (word === value && (!list[at - 1]?.startsWith('-') || list[at - 1] === '--')) ||
            word === `--value=${value}`
          : (word === value && list[at - 1] === slot) || word === `${slot}=${value}`,
      ),
    )
  expect(
    words.some(inSlot),
    `${JSON.stringify(value)} as one word for ${typedFor.join(' or ')} in ${JSON.stringify(lines)}`,
  ).toBe(true)
}
