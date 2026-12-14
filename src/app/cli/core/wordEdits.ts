/**
 * Edits of a command's words, for the commands an answer offers (`next`). They read words the way
 * the parser does once the words are canonical (see `canonicalWords`): before the `--` separator a
 * word that starts with `--` is an option, and an option value that would read as an option is
 * joined to its option. Every edit keeps the words canonical.
 */

const PREVIEW = 'dry-run'

/** Whether a value standing as a word of its own could read as an option; a lone `-` is stdin. */
export function readsAsOption(value: string): boolean {
  return value.startsWith('-') && value !== '-'
}

/** `--option value`, or `--option=value` when the value alone would read as an option. */
export function optionWord(option: string, value: string): string[] {
  return readsAsOption(value) ? [`--${option}=${value}`] : [`--${option}`, value]
}

/**
 * Rebuild argv in place: set `--option value` (replacing every spelling of it, inline or not),
 * or drop it with null. Words after `--` are never touched. isFlag: a boolean option, written
 * alone, followed by true|false, or negated (`--no-option`).
 */
export function setOption(
  words: string[],
  option: string,
  value: string | null,
  isFlag = false,
): void {
  const flag = `--${option}`
  let placed = false
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === '--') {
      break
    }
    if (isFlag && word === `--no-${option}`) {
      words.splice(index, 1)
      index -= 1
      continue
    }
    const inline = word.startsWith(`${flag}=`)
    if (word !== flag && !inline) {
      continue
    }
    const width = inline || (isFlag && !['true', 'false'].includes(words[index + 1] ?? '')) ? 1 : 2
    if (value === null || placed) {
      words.splice(index, width)
      index -= 1
      continue
    }
    const written = inline ? [`${flag}=${value}`] : optionWord(option, value)
    words.splice(index, width, ...written)
    index += written.length - 1
    placed = true
  }
  if (!placed && value !== null) {
    const end = words.indexOf('--')
    words.splice(end === -1 ? words.length : end, 0, ...optionWord(option, value))
  }
}

/**
 * A boolean option as the parser reads the caller's words, in every spelling it accepts
 * (`--x`, `--x=true|false`, `--x true|false`, `--no-x`): undefined when the option is absent,
 * false when any spelling turns it off.
 */
export function flagValue(words: readonly string[], option: string): boolean | undefined {
  const flag = `--${option}`
  let on = false
  let off = false
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index]
    if (word === '--') {
      break
    }
    if (word === `--no-${option}` || word === `${flag}=false`) {
      off = true
    } else if (word === `${flag}=true`) {
      on = true
    } else if (word === flag) {
      const next = words[index + 1]
      if (next === 'false') {
        off = true
      } else {
        on = true
      }
    }
  }
  return off ? false : on ? true : undefined
}

/**
 * The words as a preview: every spelling of --dry-run replaced by one, before a `--`. Words that
 * already carry the one plain --dry-run are returned as they are, in the caller's order.
 */
export function previewWords(words: readonly string[]): string[] {
  const end = words.indexOf('--')
  const options = end === -1 ? words : words.slice(0, end)
  const spelled = options.flatMap((word, index) =>
    new RegExp(`^--(no-)?${PREVIEW}(=|$)`).test(word) ? [index] : [],
  )
  if (
    spelled.length === 1 &&
    options[spelled[0]] === `--${PREVIEW}` &&
    !['true', 'false'].includes(options[spelled[0] + 1] ?? '')
  ) {
    return [...words]
  }
  const preview = [...words]
  setOption(preview, PREVIEW, null, true)
  const separator = preview.indexOf('--')
  preview.splice(separator === -1 ? preview.length : separator, 0, `--${PREVIEW}`)
  return preview
}
