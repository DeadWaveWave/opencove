import { BARE_WORD, DOUBLE_QUOTE_SPECIAL } from './shellWord'

/** The shells a `next` command is rendered for. */
export type ShellFlavour = 'posix' | 'powershell'

/**
 * The words of a command built from `shellWord` words, or null when the command is anything else
 * (an unquoted `;`, `|`, `&`, `$`, a backtick, an unterminated quote, a double-quoted word
 * `shellWord` would not produce). Strict on purpose: a caller leaves an unknown command unchanged.
 */
export function decodeShellWords(command: string): string[] | null {
  const words: string[] = []
  let index = 0
  while (index < command.length) {
    if (command[index] === ' ') {
      index += 1
      continue
    }
    const word = readWord(command, index)
    if (!word || (word.end < command.length && command[word.end] !== ' ')) {
      return null
    }
    words.push(word.value)
    index = word.end
  }
  return words
}

function readWord(command: string, start: number): { value: string; end: number } | null {
  const first = command[start]
  if (first === '"') {
    const close = command.indexOf('"', start + 1)
    const value = close < 0 ? '' : command.slice(start + 1, close)
    const canonical =
      value === '@self' || (value.includes("'") && !DOUBLE_QUOTE_SPECIAL.test(value))
    return close < 0 || !canonical ? null : { value, end: close + 1 }
  }
  if (first === "'") {
    // 'a' then any number of \'  'b' pieces: the POSIX form of a value with apostrophes.
    const parts: string[] = []
    let at = start
    for (;;) {
      const close = command.indexOf("'", at + 1)
      if (close < 0) {
        return null
      }
      parts.push(command.slice(at + 1, close))
      at = close + 1
      if (!command.startsWith("\\''", at)) {
        return { value: parts.join("'"), end: at }
      }
      at += 2
    }
  }
  let end = start
  while (end < command.length && command[end] !== ' ') {
    end += 1
  }
  const value = command.slice(start, end)
  return BARE_WORD.test(value) ? { value, end } : null
}

/** PowerShell reads U+2018-U+201B as apostrophes too. */
const POWERSHELL_APOSTROPHE = /['‘’‚‛]/
const POWERSHELL_APOSTROPHES = /['‘’‚‛]/g
/** No comma (a bare `a,b` is two arguments), no leading `@` (splatting). */
const POWERSHELL_BARE = /^[A-Za-z0-9_./:=+-]+$/

/** One argument for PowerShell: bare, `'value'`, `"value"`, or `'…''…'`. */
export function powerShellWord(value: string): string {
  // A bare `--` ends a PowerShell function's parameters; quoted, it is passed on as written.
  if (POWERSHELL_BARE.test(value) && value !== '--') {
    return value
  }
  if (!POWERSHELL_APOSTROPHE.test(value)) {
    return `'${value}'`
  }
  if (!DOUBLE_QUOTE_SPECIAL.test(value)) {
    return `"${value}"`
  }
  return `'${value.replace(POWERSHELL_APOSTROPHES, quote => quote + quote)}'`
}

/** A canonical (`shellWord`) command as the caller's shell reads it; unknown text is unchanged. */
export function renderShellCommand(command: string, flavour: ShellFlavour): string {
  if (flavour === 'posix') {
    return command
  }
  const words = decodeShellWords(command)
  return words ? words.map(powerShellWord).join(' ') : command
}
