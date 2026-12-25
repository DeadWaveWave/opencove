/**
 * What an agent's program prints around the work itself. The digest leaves these rows out, but a
 * few of them say something nothing else does.
 */
export interface AgentScreenChrome {
  /**
   * As the program names it, "Opus 4.6" or "gpt-5.6-codex"; it stands there until it scrolls off.
   * Empty under a header that names none yet: the agent before it had another one.
   */
  model: string | null
  /** What the running turn has written, as the spinner counts it: "2.1k". */
  tokens: string | null
  /** Percent of its context that is left. */
  contextLeft: number | null
}

/** "✻ Harmonizing… (1m 12s · ↓ 2.1k tokens · esc to interrupt)" */
const TURN_TOKENS = /^\s*[·✢✳✶✻✽*]\s+\S[^…]*…\s*\(.*[↓↑]\s*([\d.,]+[km]?) tokens\b/iu
/**
 * "37% context left" of Codex; "Context low (12% remaining)", "8% until auto-compact" and, before
 * that, "Context left until auto-compact: 8%" of Claude Code.
 */
const CONTEXT_LEFT =
  /(?<!\d)(\d{1,3})% (?:context left|until auto-compact)\b|\bcontext left(?: until auto-compact)?: (\d{1,3})%|\bcontext low \((\d{1,3})% remaining\)/iu
/** "88% context used": the same told the other way round. */
const CONTEXT_USED = /(?<!\d)(\d{1,3})% context used\b/iu

/** "gpt-5.6-codex high · 78% left · ~/dev/lumen": the status bar of Codex. */
const STATUS_MODEL = /^([a-z][\w./-]*\d[\w./-]*)( (?:none|minimal|low|medium|high|xhigh|max))?$/u
/** Without its effort only a known name is a model: "feature-2 · ~/dev" can be a status line too. */
const KNOWN_MODEL = /^(?:gpt-|codex-|o\d\b|claude-|gemini-)/u
const STATUS_LEFT = /^(?:context )?(\d{1,3})% (?:context )?left$/iu
/** Only hints and meters stand below an input box, and never more rows than these. */
const ROWS_BELOW_INPUT = 4

/** "╭─── Claude Code v2.0.14 ───╮" and "│ >_ OpenAI Codex (v0.98.0) │", not a sentence with the name. */
const CLAUDE_HEADER = /^[^\p{L}\p{N}⏺●•❯›]*Claude Code v?\d[\d.]*[^\p{L}\p{N}]*$/u
const CODEX_HEADER = /^[^\p{L}\p{N}⏺●•❯›]*OpenAI Codex\b/u
/** The rows of a header, with the tips that older versions print beside it. */
const HEADER_ROWS = 14
const FRAME = /[│┃║]/u
const HEADER_END = /^\s*(?:[╰└┗╚][─━═]|[❯›>⏺●•]\s)/u
const LOGO = /[\u2580-\u259f]/gu
/** "Opus 4.6 · Claude Max": the model, and who pays for it. */
const CLAUDE_MODEL =
  /^(\S[^·]{1,48}?)\s+·\s+(?:Claude (?:Max|Pro|API|Team|Enterprise)|API Usage|Amazon Bedrock|Google Vertex|Microsoft Foundry)\b/u
const CODEX_MODEL = /^\s*model:\s+(?!loading\b)(\S+)/iu

/** The first thing an agent's program prints when it starts. */
export const isAgentHeader = (row: string): boolean =>
  CLAUDE_HEADER.test(row) || CODEX_HEADER.test(row)

const percent = (text: string | undefined): number | null =>
  text === undefined || Number(text) > 100 ? null : Number(text)

function readContextLeft(row: string): number | null {
  const [, ...counts] = CONTEXT_LEFT.exec(row) ?? []
  const left = percent(counts.find(count => count !== undefined))
  const used = percent(CONTEXT_USED.exec(row)?.[1])
  return left ?? (used === null ? null : 100 - used)
}

function readHeaderModel(rows: readonly string[]): string | null {
  const at = rows.findLastIndex(isAgentHeader)
  if (at < 0) {
    return null
  }
  const pattern = CODEX_HEADER.test(rows[at]!) ? CODEX_MODEL : CLAUDE_MODEL
  for (const row of rows.slice(at + 1, at + HEADER_ROWS)) {
    if (HEADER_END.test(row)) {
      break
    }
    for (const cell of row.split(FRAME)) {
      const model = pattern.exec(cell.replace(LOGO, ' ').trim())?.[1]
      if (model) {
        return model
      }
    }
  }
  return ''
}

function readStatusBar(
  rows: readonly string[],
): Pick<AgentScreenChrome, 'model' | 'contextLeft'> | null {
  // From the bottom: the rows above the bar may still belong to what the agent wrote.
  for (const row of rows
    .filter(text => text.trim())
    .slice(-ROWS_BELOW_INPUT)
    .toReversed()) {
    const parts = row.trim().split(/\s+·\s+/u)
    const [, model, effort] = STATUS_MODEL.exec(parts[0] ?? '') ?? []
    const left = parts.slice(1).flatMap(part => STATUS_LEFT.exec(part)?.[1] ?? [])[0]
    if (
      model &&
      (effort || KNOWN_MODEL.test(model)) &&
      (left !== undefined || parts.slice(1).some(part => /^(?:~|[a-z]:)?[\\/]/iu.test(part)))
    ) {
      return { model, contextLeft: percent(left) }
    }
    const contextLeft = readContextLeft(row)
    if (contextLeft !== null) {
      return { model: null, contextLeft }
    }
  }
  return null
}

/** Null where the screen shows none of it. */
export function readAgentScreenChrome(rows: readonly string[]): AgentScreenChrome | null {
  const status = readStatusBar(rows)
  const spinner = rows.findLast(row => TURN_TOKENS.test(row))
  const chrome: AgentScreenChrome = {
    model: status?.model ?? readHeaderModel(rows),
    tokens: spinner === undefined ? null : (TURN_TOKENS.exec(spinner)?.[1] ?? null),
    contextLeft: status?.contextLeft ?? null,
  }
  return chrome.model === null && chrome.tokens === null && chrome.contextLeft === null
    ? null
    : chrome
}
