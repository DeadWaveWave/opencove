import { DOUBLE_QUOTE_SPECIAL, shellWord } from './shellWord'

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

/**
 * One word as sh reads it (bare characters, '…', "…" and backslash escapes), accepted only when it
 * is exactly how `shellWord` writes the value it decodes to.
 */
function readWord(command: string, start: number): { value: string; end: number } | null {
  let value = ''
  let at = start
  while (at < command.length && command[at] !== ' ') {
    const char = command[at]
    if (char === "'") {
      const close = command.indexOf("'", at + 1)
      if (close < 0) {
        return null
      }
      value += command.slice(at + 1, close)
      at = close + 1
    } else if (char === '"') {
      const piece = doubleQuoted(command, at + 1)
      if (!piece) {
        return null
      }
      value += piece.value
      at = piece.end
    } else if (char === '\\') {
      if (at + 1 >= command.length) {
        return null
      }
      value += command[at + 1]
      at += 2
    } else {
      value += char
      at += 1
    }
  }
  return shellWord(value) === command.slice(start, at) ? { value, end: at } : null
}

/** The inside of a double-quoted piece from `start` to its closing quote. */
function doubleQuoted(command: string, start: number): { value: string; end: number } | null {
  let value = ''
  for (let at = start; at < command.length; at += 1) {
    const char = command[at]
    if (char === '"') {
      return { value, end: at + 1 }
    }
    if (char === '$' || char === '`') {
      return null
    }
    if (char === '\\' && '\\"$`'.includes(command[at + 1] ?? '')) {
      at += 1
      value += command[at]
      continue
    }
    value += char
  }
  return null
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
