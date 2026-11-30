import fs from 'node:fs/promises'
import {
  normalizeSessionPreview,
  parseClaudeFirstUserPreview,
  readFirstMatchingJsonlValue,
} from './AgentSessionCatalog.preview'

// Claude Code re-appends its title records near the end of the transcript as the session
// grows (measured on 52 real transcripts up to 790 MB: the latest one always sat within the
// last 32 KB), the same tail its own `/resume` picker reads.
const CLAUDE_TITLE_CHUNK_BYTES = 64 * 1024
// Safety valve: a giant trailing record (a pasted image, a long tool result) can push the
// title block further back. Reading stops here; memory stays bounded by the same figure.
export const CLAUDE_TITLE_MAX_TAIL_BYTES = 32 * 1024 * 1024
// The first typed prompt follows the startup records, and a pasted image makes that one record
// hundreds of KB (measured: 495 KB at offset 6 KB), so the head budget is larger than 64 KB.
const CLAUDE_FIRST_PROMPT_MAX_BYTES = 1024 * 1024
// Transcripts are append-only, so what was read stays true. Titles refresh at every turn end:
// remembering the last read keeps that cost at the bytes appended since.
const MAX_MEMOIZED_TRANSCRIPTS = 1024

const CUSTOM_TITLE_MARKER = Buffer.from('"custom-title"')
const AI_TITLE_MARKER = Buffer.from('"ai-title"')
const NEWLINE = 0x0a

interface ClaudeTitles {
  custom: string | null
  ai: string | null
}

interface TitleScan extends ClaudeTitles {
  /** Offset just past the last complete record read, or null if none was seen. */
  completeEnd: number | null
}

const titleMemo = new Map<string, ClaudeTitles & { sessionId: string; completeEnd: number }>()
const firstPromptMemo = new Map<string, string | null>()

function remember<T>(memo: Map<string, T>, key: string, value: T): void {
  memo.delete(key)
  if (memo.size >= MAX_MEMOIZED_TRANSCRIPTS) {
    const oldest = memo.keys().next().value
    if (oldest !== undefined) {
      memo.delete(oldest)
    }
  }
  memo.set(key, value)
}

function parseTitleRecord(line: Buffer, sessionId: string): Partial<ClaudeTitles> | null {
  const custom = line.includes(CUSTOM_TITLE_MARKER)
  if (!custom && !line.includes(AI_TITLE_MARKER)) {
    return null
  }

  let record: { type?: unknown; customTitle?: unknown; aiTitle?: unknown; sessionId?: unknown }
  try {
    record = JSON.parse(line.toString('utf8'))
  } catch {
    return null
  }

  // A forked session (e.g. `/btw`) carries its parent's title records under the parent's id.
  if (!record || (record.sessionId !== undefined && record.sessionId !== sessionId)) {
    return null
  }

  const title =
    record.type === 'custom-title'
      ? normalizeSessionPreview(record.customTitle)
      : record.type === 'ai-title'
        ? normalizeSessionPreview(record.aiTitle)
        : null
  if (!title) {
    return null
  }
  return record.type === 'custom-title' ? { custom: title } : { ai: title }
}

/** Complete lines of `region` after `firstNewline`, last first, plus the partial line before it. */
function splitCompleteLines(
  region: Buffer,
  firstNewline: number,
): { lines: Buffer[]; partial: Buffer } {
  const lines: Buffer[] = []
  let lineEnd = region.length
  for (let index = region.length - 1; index > firstNewline; index -= 1) {
    if (region[index] === NEWLINE) {
      lines.push(region.subarray(index + 1, lineEnd))
      lineEnd = index
    }
  }
  lines.push(region.subarray(firstNewline + 1, lineEnd))
  return { lines, partial: region.subarray(0, Math.max(0, firstNewline)) }
}

/**
 * Reads [floor, size) backwards and keeps the newest record of each kind. Stops at a rename,
 * or one chunk past the newest generated title (Claude Code re-appends both together).
 */
async function scanTitlesBackwards(
  filePath: string,
  size: number,
  sessionId: string,
  floor: number,
  floorStartsLine: boolean,
): Promise<TitleScan> {
  const scan: TitleScan = { custom: null, ai: null, completeEnd: null }
  let chunksAfterAiTitle = 0
  const handle = await fs.open(filePath, 'r')
  try {
    let end = size
    // Parts of the line that continues past `end`, in file order. Kept as a list so a huge
    // record spanning many chunks is concatenated once, not once per chunk.
    let carry: Buffer[] = []

    while (end > floor) {
      const start = Math.max(floor, end - CLAUDE_TITLE_CHUNK_BYTES)
      const chunk = Buffer.allocUnsafe(end - start)
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, start)
      if (bytesRead !== chunk.length) {
        break
      }
      if (scan.completeEnd === null && chunk.lastIndexOf(NEWLINE) !== -1) {
        scan.completeEnd = start + chunk.lastIndexOf(NEWLINE) + 1
      }

      const lineStart = start === floor && floorStartsLine
      const firstNewline = lineStart ? -1 : chunk.indexOf(NEWLINE)
      if (firstNewline === -1 && !lineStart) {
        carry.unshift(chunk)
      } else {
        const region = carry.length > 0 ? Buffer.concat([chunk, ...carry]) : chunk
        const { lines, partial } = splitCompleteLines(region, firstNewline)
        for (const line of lines) {
          const record = parseTitleRecord(line, sessionId)
          if (record?.custom) {
            scan.custom = record.custom
            return scan
          }
          scan.ai ??= record?.ai ?? null
        }
        carry = partial.length > 0 ? [partial] : []
      }

      if (scan.ai !== null && ++chunksAfterAiTitle > 1) {
        break
      }
      end = start
    }
    if (scan.completeEnd === null && end <= floor && floorStartsLine) {
      scan.completeEnd = floor
    }
    return scan
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/**
 * The display title Claude Code gives a session: the user's `/rename` (`custom-title`)
 * over the latest generated `ai-title`, or null when the transcript has neither.
 */
export async function readClaudeSessionTitle(
  filePath: string,
  size: number,
  sessionId: string,
): Promise<string | null> {
  const memo = titleMemo.get(filePath)
  const previous = memo?.sessionId === sessionId && memo.completeEnd <= size ? memo : null
  try {
    const scan = previous
      ? await scanTitlesBackwards(filePath, size, sessionId, previous.completeEnd, true)
      : await scanTitlesBackwards(
          filePath,
          size,
          sessionId,
          Math.max(0, size - CLAUDE_TITLE_MAX_TAIL_BYTES),
          size <= CLAUDE_TITLE_MAX_TAIL_BYTES,
        )
    const titles: ClaudeTitles = {
      custom: scan.custom ?? previous?.custom ?? null,
      ai: scan.ai ?? previous?.ai ?? null,
    }
    if (scan.completeEnd !== null) {
      remember(titleMemo, filePath, { ...titles, sessionId, completeEnd: scan.completeEnd })
    }
    return titles.custom ?? titles.ai
  } catch {
    // An unreadable transcript keeps what was last read; the caller falls back to the prompt.
    return previous ? (previous.custom ?? previous.ai) : null
  }
}

/** The first prompt the user typed. The head of a transcript never changes once written. */
export async function readClaudeFirstPrompt(
  filePath: string,
  size: number,
): Promise<string | null> {
  const memo = firstPromptMemo.get(filePath)
  if (memo !== undefined) {
    return memo
  }

  const prompt = await readFirstMatchingJsonlValue(
    filePath,
    parseClaudeFirstUserPreview,
    CLAUDE_FIRST_PROMPT_MAX_BYTES,
  )
  if (prompt !== null || size >= CLAUDE_FIRST_PROMPT_MAX_BYTES) {
    remember(firstPromptMemo, filePath, prompt)
  }
  return prompt
}

/** Forgets what was read. Only for tests that reuse paths with different contents. */
export function clearClaudeTranscriptMemo(): void {
  titleMemo.clear()
  firstPromptMemo.clear()
}
