/** One row of a terminal screen, as xterm holds it. */
export interface TerminalScreenRow {
  text: string
  /** The row continues the one above: the terminal wrapped it, not the program. */
  wrapped: boolean
}

/** A choice an agent's screen asks you to make: what it is about, and the answers it offers. */
export interface TerminalScreenDialog {
  text: string | null
  options: readonly string[]
}

export interface TerminalScreenText {
  /** The rows that mean something, oldest first. */
  lines: readonly string[]
  /** The numbered choice at the bottom of the screen, if there is one. */
  dialog: TerminalScreenDialog | null
}

const MAX_LINE_LENGTH = 240
const MAX_DIALOG_LINES = 6
/** Below an input box there is only a hint or two; more than this and it is not the input box. */
const MAX_ROWS_BELOW_INPUT = 3

const FRAMED_ROW = /^\s*[│┃║]\s?(.*?)\s*[│┃║]?\s*$/u
const FRAME_TOP = /^\s*[╭┌┏╔]/u
const FRAME_BOTTOM = /^\s*[╰└┗╚][─━═]/u
/** Drawn with quadrant blocks, which only logos use; progress bars use whole and shaded blocks. */
const LOGO = /[▖-▟]/u
const BANNER_FRAME = /OpenAI Codex|Claude Code|Welcome to/u
const RULE = /^[\s─━═╌╍┄┅┈┉╴╶╭╮╰╯┌┐└┘├┤┬┴┼┏┓┗┛╔╗╚╝▔▁▀▄]+$/u
const ASCII_RULE = /^\s*([-=_~*]\s?)\1{3,}\s*$/u
/** "❯ 1. Yes" is an answer, "❯ fix the test" is what you typed. */
const INPUT_ROW = /^\s*[❯›>](?!\s*\d+[.)]\s)(?:\s|$)/u
const OPTION_ROW = /^\s*(?:[❯›>→]\s*)?(\d+)[.)]\s+(\S.*)$/u
const SELECTED_OPTION_ROW = /^\s*[❯›>→]\s*\d+[.)]\s/u
/** The keys a program explains at the edge of its screen. They never say what is going on. */
const KEY_HINT =
  /\b(?:esc|ctrl\+c) to (?:interrupt|cancel|exit|stop)\b|\(shift\+tab to cycle\)|\? for shortcuts|\benter to (?:confirm|select|submit)\b|\bctrl\+[a-z] to \w+|\btab to (?:amend|queue|cycle)\b|\bpress \S+ to (?:show help|quit|exit)\b|F1\s?Help\s*F2/iu
/** "✻ Worked for 1m 12s": the card tells the time itself. */
const TURN_SUMMARY = /^\s*[^\p{L}\p{N}]*\p{L}+ for (?:\d+[hms]\s?){1,3}[─━]*\s*$/u
/** "✻ Harmonizing… (42s · 2.1k tokens)" */
const SPINNER = /^\s*[·✢✳✶✻✽*]\s+\S[^…]*…(?:\s*\([^)]*\))?\s*$/u
/** "gpt-5 high · 78% left · ~/dev": the status bar under an input box. */
const STATUS_BAR = /\d+% (?:context )?left\b|^\s*⏵⏵/u
const SHELL_PROMPT = /(?:^|\s|[)\]~\w/\\])(?:[$#❯➜»λ>]|(?<!\d)%)$/u
const GENERIC_QUESTION =
  /^(?:do you want|would you like) to (?:proceed|run the following command)\?$/iu
const SHELL_TOOL_HEADING = /^(?:bash|shell) command$/iu

/** When a line was logged matters less on a card than what it says. */
const TIMESTAMP =
  /^\s*\[?(?:\d{4}-\d{2}-\d{2}[T ])?\d{1,2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z| ?[AP]M)?\]?\s+(?=\S)/u
/**
 * And where a file lies less than which one it is. Two directories or more, and no URL. Every
 * package has an `index.ts`, so such a file keeps the directory that tells it from the others.
 */
const DIRECTORIES =
  /(?<![\w.~:\\/-])(?:[a-z]:|~|\.{1,2})?[\\/]?(?:(?:[\w@.+-]+[\\/])+(?=[\w@.+-]+[\\/](?:index|mod|page|route|layout|package|readme|__init__)\.)|(?:[\w@.+-]+[\\/]){2,}(?=[\w@.+-]*\.\w))/giu
export const SHORTENED_PATH = '…/'

/** "97 + const a = 1": a line of code that an edit changed. */
const CHANGED_ROW = /^\s*\d+ [+-](?!\d)/u
/** A changed line, an unchanged one near it, or the gap between two places in the file. */
const DIFF_ROW = /^\s*(?:\d+(?:$| {2}| [+-](?!\d))|⋮)/u
/** The rest of a line of code that was too long for the screen. */
const DIFF_CONTINUATION = /^\s{6,}\S/u

const isRule = (text: string): boolean => RULE.test(text) || ASCII_RULE.test(text)

function joinWrappedRows(rows: readonly TerminalScreenRow[]): string[] {
  const lines: string[] = []
  for (const row of rows) {
    if (row.wrapped && lines.length > 0) {
      lines[lines.length - 1] += row.text
    } else {
      lines.push(row.text)
    }
  }
  return lines.map(line => line.trimEnd())
}

/** Drops boxes that only introduce the program, and the side borders of every other box. */
function unframe(lines: readonly string[]): string[] {
  const result: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    if (FRAME_TOP.test(lines[index])) {
      const end = lines.findIndex((line, at) => at > index && FRAME_BOTTOM.test(line))
      if (end > 0 && lines.slice(index, end).some(line => BANNER_FRAME.test(line))) {
        index = end
        continue
      }
    }
    // Rules stay for now: they tell where the input box starts.
    const inside = isRule(lines[index]) ? null : FRAMED_ROW.exec(lines[index])
    result.push(inside ? inside[1] : lines[index])
  }
  return result
}

/** An edit already says its file and how many lines it changed; the code itself is no summary. */
function dropDiffs(lines: readonly string[]): string[] {
  const result: string[] = []
  for (let index = 0; index < lines.length; index += 1) {
    let end = index
    while (
      end < lines.length &&
      (DIFF_ROW.test(lines[end]) || (end > index && DIFF_CONTINUATION.test(lines[end])))
    ) {
      end += 1
    }
    if (lines.slice(index, end).some(line => CHANGED_ROW.test(line))) {
      index = end - 1
    } else {
      result.push(lines[index])
    }
  }
  return result
}

/** The screen above an agent's input box: the box and everything under it is its own chrome. */
function cutInputBox(lines: readonly string[]): readonly string[] {
  const input = lines.findLastIndex(line => INPUT_ROW.test(line))
  if (input < 0) {
    return lines
  }
  const above = input > 0 && isRule(lines[input - 1])
  const closing = lines.findIndex((line, at) => at > input && isRule(line))
  if (above && closing > 0) {
    return lines.slice(0, input - 1)
  }
  const below = lines.slice(input + 1).filter(line => line.trim() !== '')
  const isLast =
    below.length <= 1 ||
    (below.length <= MAX_ROWS_BELOW_INPUT &&
      below.every(line => KEY_HINT.test(line) || STATUS_BAR.test(line)))
  return isLast ? lines.slice(0, input) : lines
}

const shorten = (line: string): string =>
  line.replace(DIRECTORIES, SHORTENED_PATH).slice(0, MAX_LINE_LENGTH)

const isChrome = (line: string): boolean =>
  line.trim() === '' ||
  isRule(line) ||
  LOGO.test(line) ||
  KEY_HINT.test(line) ||
  STATUS_BAR.test(line) ||
  TURN_SUMMARY.test(line) ||
  SPINNER.test(line)

/** Keeps the shape of the text, not the width of the screen it was laid out for. */
function tidyAgentLine(line: string): string {
  return line
    .replace(/^\s*[⏺●•◦]\s+/u, '')
    .replace(/^\s*[⎿└]\s*/u, '  ')
    .replace(/^\s{3,}/u, '  ')
}

function readDialog(lines: readonly string[]): TerminalScreenDialog | null {
  const last = lines.findLastIndex(line => OPTION_ROW.test(line))
  if (last < 0) {
    return null
  }
  // Up to the first answer. A long answer continues on indented rows without a number.
  let first = last
  for (let index = last; index >= 0; index -= 1) {
    const option = OPTION_ROW.exec(lines[index])
    if (option) {
      first = index
      if (option[1] === '1') {
        break
      }
    } else if (!/^\s{3,}\S/u.test(lines[index])) {
      break
    }
  }
  const optionRows = lines.slice(first).filter(line => !isChrome(line))
  if (
    OPTION_ROW.exec(lines[first])?.[1] !== '1' ||
    !optionRows.some(line => SELECTED_OPTION_ROW.test(line))
  ) {
    return null
  }
  const options: string[] = []
  for (const row of optionRows) {
    const option = OPTION_ROW.exec(row)
    if (option) {
      options.push(option[2].trim())
    } else if (/^\s{3,}\S/u.test(row)) {
      options[options.length - 1] += ` ${row.trim()}`
    }
  }

  const top = lines.slice(0, first).findLastIndex(line => isRule(line) && !/[╌╍┄┅┈┉]/u.test(line))
  const body = lines
    .slice(top + 1, first)
    .filter(line => !isChrome(line))
    .map(line => line.trim().replace(/^\$\s+/u, ''))
    .filter(line => !GENERIC_QUESTION.test(line) && !SHELL_TOOL_HEADING.test(line))
  const question = body.at(-1)?.endsWith('?') ? body.pop() : undefined
  const text = [...(question ? [question] : []), ...body].slice(0, MAX_DIALOG_LINES).join('\n')
  return {
    text: text === '' ? null : text,
    options: options.map(option => option.replace(/\s*\((?:[a-z]|esc|shift\+tab)\)$/iu, '')),
  }
}

/**
 * What a terminal screen says, without what the program draws around it. An agent's screen is
 * mostly chrome: a logo, an input box, a spinner, key hints. The rules are few and only drop a row
 * they recognise, so an unknown program shows its screen as it is.
 */
export function summarizeTerminalScreen(
  rows: readonly TerminalScreenRow[],
  { isAgent, cursorRow }: { isAgent: boolean; cursorRow: number },
): TerminalScreenText {
  if (!isAgent) {
    const prompt = rows[cursorRow]
    // The last prompt waits for a command that nobody typed yet.
    const written =
      prompt && SHELL_PROMPT.test(prompt.text.trimEnd())
        ? rows.filter((_, row) => row !== cursorRow)
        : rows
    const lines = joinWrappedRows(written).filter(line => !isChrome(line))
    return {
      lines: lines.map(line => shorten(line.replace(TIMESTAMP, ''))),
      dialog: null,
    }
  }

  const screen = dropDiffs(unframe(joinWrappedRows(rows)))
  const dialog = readDialog(screen)
  const lines = (dialog ? screen : cutInputBox(screen))
    .filter(line => !isChrome(line))
    .map(line => shorten(tidyAgentLine(line)))
  return { lines, dialog }
}
