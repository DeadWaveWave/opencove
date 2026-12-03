/**
 * Finds the calls that write text into a terminal (or into the stream a terminal replays) and says
 * whether their argument spells a bare line feed. A lexical scan: no TypeScript API is available
 * (the toolchain's compiler is native) and the call shapes are few.
 */

const NAMED_SINKS = [
  'handleChunk',
  'writeChunk',
  'writeTerminalReplayAsync',
  'writeTerminalChunkAndCapture',
  'appendInactiveTerminalChunk',
]
const SINK_PATTERN = new RegExp(
  String.raw`(?<![\w$.])(?:(?:this\.)?(?:terminal|xterm)\.(?:write|writeln)|(?:[\w$]+\.)?(?:${NAMED_SINKS.join('|')}))\s*\(`,
  'g',
)
/** Builders whose result is safe by construction: they emit CR+LF only. */
const LOCAL_TEXT_BUILDERS = ['localTerminalText', 'formatProcessExitNotice']

export type TerminalWriteSite = { line: number; sink: string; bareLineFeed: boolean }

/** The text between the parenthesis that opens at `open` and its match, skipping quoted text. */
function readBalancedArguments(source: string, open: number): string {
  let depth = 0
  let quote: string | null = null
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]!
    if (quote) {
      if (char === '\\') {
        index += 1
      } else if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char
    } else if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth -= 1
      if (depth === 0) {
        return source.slice(open + 1, index)
      }
    }
  }
  return source.slice(open + 1)
}

function withoutLocalTextBuilders(text: string): string {
  let result = text
  for (const builder of LOCAL_TEXT_BUILDERS) {
    const pattern = new RegExp(String.raw`(?<![\w$.])${builder}\s*\(`, 'g')
    for (let match = pattern.exec(result); match; match = pattern.exec(result)) {
      const open = match.index + match[0].length - 1
      const inner = readBalancedArguments(result, open)
      result = `${result.slice(0, match.index)}''${result.slice(open + inner.length + 2)}`
      pattern.lastIndex = match.index
    }
  }
  return result
}

/** A `\n` escape without a `\r` before it, or a raw line break inside a template literal. */
function spellsBareLineFeed(argumentText: string): boolean {
  return /(?<!\\r)\\n/.test(argumentText) || /`[^`]*\n[^`]*`/.test(argumentText)
}

export function findTerminalWriteSites(source: string): TerminalWriteSite[] {
  const sites: TerminalWriteSite[] = []
  for (const match of source.matchAll(SINK_PATTERN)) {
    const open = match.index + match[0].length - 1
    const argumentText = withoutLocalTextBuilders(readBalancedArguments(source, open))
    sites.push({
      line: source.slice(0, match.index).split('\n').length,
      sink: match[0].replace(/\s*\($/, ''),
      bareLineFeed: spellsBareLineFeed(argumentText),
    })
  }
  return sites
}
