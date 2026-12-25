import { isAgentHeader } from './agentScreenChrome'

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
  /** Where in `lines` that choice begins, with what it is about. */
  dialogAt?: number
}

const MAX_LINE_LENGTH = 240
const MAX_DIALOG_LINES = 20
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
/** "❯ 1. Yes" is an answer, "❯ fix the test" is what you typed; its next rows are indented. */
const INPUT_ROW = /^ ?[❯›>](?!\s*\d+[.)]\s)(?:\s|$)/u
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
/** "Read 96 lines (ctrl+o to expand)": what came out of a call, and only then a hint. */
const EXPAND_HINT = /^(?!\s*[⏺●•])(.*?)\s*\(ctrl\+[a-z] to expand\)\s*$/iu
/** Codex writes the rest of a long command behind a bar: "  │ --reporter verbose". */
const RAN_ROW = /^\s*[•◦]\s+(?:Ran|Running)\s/u
const COMMAND_CONTINUATION = /^ {2}│ (\S.*?)\s*$/u
const GENERIC_QUESTION =
  /^(?:do you want|would you like) to (?:proceed|run the following command|make the following edits)\?$/iu
/** Codex asks first and shows what it is about below; Claude shows it and asks last. */
const OPENING_QUESTION = /^(?:do you want|would you like) to .*\?$/iu
const COMMAND_ROW = /^\$\s+/u
const SHELL_TOOL_HEADING = /^(?:bash|shell) command$/iu
/** Claude explains a command in a sentence: "Dry-run the release", but not "NODE_ENV=test pnpm test". */
const EXPLANATION = /^(?:\p{Lu}\p{Ll}*(?:[ .,-]|$)|\p{Lo})/u
const WIDE =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/gu
/** A border and a space. */
const FRAME_MARGIN = 2
/** The upper edge of a dialog, across the whole screen. */
const DIALOG_TOP = /^[─━═▔╭┌┏╔][─━═▔╮┐┓╗]{7,}\s*$/u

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

/** A prompt that waits for a command nobody typed yet. */
export const isShellPrompt = (text: string): boolean => SHELL_PROMPT.test(text.trimEnd())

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
    const continued = COMMAND_CONTINUATION.exec(lines[index])
    if (continued && RAN_ROW.test(result.at(-1) ?? '')) {
      result[result.length - 1] += ` ${continued[1]}`
      continue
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
  const isHint = (line: string): boolean => KEY_HINT.test(line) || STATUS_BAR.test(line)
  // A long draft goes on under its first row, in the column of its text.
  const hints = below.findIndex(isHint)
  const isLast =
    below.length <= 1 ||
    (hints >= 0 &&
      below.length - hints <= MAX_ROWS_BELOW_INPUT &&
      below.slice(0, hints).every(line => /^ {2}\S/u.test(line)) &&
      below.slice(hints).every(isHint))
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

/** How many columns a text takes; Chinese, Japanese and Korean letters take two each. */
const columns = (text: string): number => text.length + (text.match(WIDE)?.length ?? 0)

interface DialogRow {
  text: string
  indent: number
}

/**
 * Puts back together what a dialog broke at its width: a row ends where the next word would not
 * fit, with the same margin left and right. A sentence under a command is a row of its own.
 */
function joinBrokenRows(rows: readonly string[], width: number): DialogRow[] {
  const joined: DialogRow[] = []
  let room = Number.POSITIVE_INFINITY
  for (const row of rows) {
    const text = row.trim()
    const start = row.length - row.trimStart().length
    const { text: before, indent } = joined.at(-1) ?? { text: '', indent: 0 }
    const word = columns(text.split(' ')[0] ?? '')
    // Only a word that is wider than the dialog is cut, and then the row above is full.
    const isCutWord =
      room <= 0 &&
      start === indent &&
      columns(before.split(' ').at(-1) ?? '') + word > width - 2 * indent
    const explains = EXPLANATION.test(text) && !EXPLANATION.test(before)
    // Under a row that is just full the space before the word went down with it.
    const isNextWord =
      room === 0 ? start === indent + 1 : start === indent && word >= room && !explains
    if (text !== '' && (isCutWord || isNextWord)) {
      const touches = isCutWord || (columns(before.at(-1) ?? '') > 1 && columns(text[0] ?? '') > 1)
      joined[joined.length - 1] = { text: `${before}${touches ? '' : ' '}${text}`, indent }
      room = width - indent - columns(row.trimEnd())
    } else {
      joined.push({ text, indent: start })
      room = text === '' ? Number.POSITIVE_INFINITY : width - start - columns(row.trimEnd())
    }
  }
  return joined
}

/** The rows of the command that a dialog asks about; none where it asks something else. */
function readCommandRows(rows: readonly DialogRow[]): readonly DialogRow[] {
  const typed = rows.findIndex(({ text }) => COMMAND_ROW.test(text))
  if (typed >= 0) {
    return rows.slice(typed)
  }
  const heading = rows.findIndex(({ text }) => SHELL_TOOL_HEADING.test(text))
  if (heading < 0) {
    return []
  }
  // Deeper than its heading, and under it a sentence that explains it.
  const below = rows.slice(heading + 1)
  const deeper = below.filter(({ indent }) => indent > rows[heading].indent)
  const command = deeper.length > 0 ? deeper : below
  const isExplained = command.length > 1 && EXPLANATION.test(command.at(-1)?.text ?? '')
  return isExplained ? command.slice(0, -1) : command
}

/**
 * What a dialog is about: the command or the question first, then what explains it. A command that
 * takes more than its first row says so with a "…", since that row alone may be harmless.
 */
function readSubject(rows: readonly DialogRow[]): string | null {
  const asked = rows.filter(({ text }) => !GENERIC_QUESTION.test(text))
  const command = readCommandRows(asked)
  const others = asked.filter(row => !command.includes(row) && !SHELL_TOOL_HEADING.test(row.text))
  const question =
    command.length === 0 && others.at(-1)?.text.endsWith('?') ? others.splice(-1) : []
  const told = [...command, ...question, ...others]
  const shown = told.slice(0, MAX_DIALOG_LINES)
  return (
    shown
      .map(({ text }, index) => {
        const goesOn =
          index === 0 ? command.length > 1 : index === shown.length - 1 && told.length > index + 1
        return `${text.replace(COMMAND_ROW, '')}${goesOn ? ' …' : ''}`
      })
      .join('\n') || null
  )
}

/** The choice at the end of the screen, and the row it begins at. */
function readDialog(
  lines: readonly string[],
): { dialog: TerminalScreenDialog; start: number } | null {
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

  const above = lines.slice(0, first)
  const edge = above.findLastIndex(line => DIALOG_TOP.test(line))
  const inside = above.slice(edge + 1)
  const isFramed =
    edge >= 0 && FRAME_TOP.test(lines[edge]) && !inside.some(line => FRAME_BOTTOM.test(line))
  // Inside a dialog every row is indented; under a rule between two messages they are not.
  const top = isFramed || inside.every(line => !/^\S/u.test(line) || isRule(line)) ? edge : -1
  const opening = above.findLastIndex(line => OPENING_QUESTION.test(line.trim()))
  const opens = opening > top && above.slice(opening + 1).some(line => line.trim() !== '')
  const start = opens ? opening : top
  const width = top < 0 ? Number.POSITIVE_INFINITY : lines[top].trimEnd().length
  const rows = joinBrokenRows(
    above.slice(opens ? opening : top + 1).map(line => (isRule(line) ? '' : line)),
    // The rows have lost the left border of a frame and the space next to it.
    isFramed ? width - 2 * FRAME_MARGIN : width,
  ).filter(({ text }) => text !== '')
  // Where it began above the screen, nobody can tell the command from the middle of it.
  const subject = start < 0 ? rows.slice(-1).filter(({ text }) => text.endsWith('?')) : rows
  return {
    dialog: {
      text: readSubject(subject),
      options: options.map(option => option.replace(/\s*\((?:[a-z]|esc|shift\+tab)\)$/iu, '')),
    },
    start: Math.max(start, 0),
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
      prompt && isShellPrompt(prompt.text) ? rows.filter((_, row) => row !== cursorRow) : rows
    const lines = joinWrappedRows(written).filter(line => !isChrome(line))
    return {
      lines: lines.map(line => shorten(line.replace(TIMESTAMP, ''))),
      dialog: null,
    }
  }

  const all = joinWrappedRows(rows)
  // An agent that runs in a shell has what was there before it above its header.
  const header = all.findLastIndex(isAgentHeader)
  const start = header > 0 && FRAME_TOP.test(all[header - 1]) ? header - 1 : Math.max(header, 0)
  const screen = dropDiffs(unframe(all.slice(start)))
  const tidy = (shown: readonly string[]): string[] =>
    shown
      .map(line => line.replace(EXPAND_HINT, '$1'))
      .filter(line => !isChrome(line))
      .map(line => shorten(tidyAgentLine(line)))
  const asks = readDialog(screen)
  if (!asks) {
    return { lines: tidy(cutInputBox(screen)), dialog: null }
  }
  const above = tidy(screen.slice(0, asks.start))
  return {
    lines: [...above, ...tidy(screen.slice(asks.start))],
    dialog: asks.dialog,
    dialogAt: above.length,
  }
}
