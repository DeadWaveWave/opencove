// Host side of the OSC 7501 Program Status Protocol (spec rev 0.4):
// https://www.superlogical.com/rex/docs/build/program-status
//
// A program reports `ESC ] 7501 ; key=value(:key=value)* ST`, ST being BEL or `ESC \`.
// This module only reads reports; it never writes a reply. Parsing is incremental across PTY
// chunks and bounded: a sequence longer than the protocol limit is discarded whole.

export type ProgramStatusState = 'idle' | 'working' | 'done' | 'blocked' | 'error' | 'clear'
export type ProgramStatusBlockedKind = 'permission' | 'question' | 'auth'

export interface ProgramStatusReport {
  readonly state: ProgramStatusState
  /** Record path; `null` addresses the root record. */
  readonly id: string | null
  readonly kind: ProgramStatusBlockedKind | null
  /** 0-100, or `null` for indeterminate / not applicable. */
  readonly progress: number | null
  readonly app: string | null
  readonly title: string | null
  readonly message: string | null
}

const OSC_PREFIX = '\u001b]7501;'
const BEL = '\u0007'
const ESC_ST = '\u001b\\'
/** Whole sequence, introducer and terminator included. */
export const PROGRAM_STATUS_MAX_SEQUENCE_BYTES = 4096
const MAX_KEY_BYTES = 16
const MAX_ID_BYTES = 128
const MAX_ID_SEGMENTS = 8
const MAX_ID_SEGMENT_BYTES = 32
const MAX_APP_BYTES = 32
const LIMITS = {
  msg: { encoded: 2732, decoded: 2048 },
  title: { encoded: 256, decoded: 192 },
} as const

const STATES: ReadonlySet<string> = new Set([
  'idle',
  'working',
  'done',
  'blocked',
  'error',
  'clear',
])
const KINDS: ReadonlySet<string> = new Set(['permission', 'question', 'auth'])
const KEY_PATTERN = /^[a-z]+$/u
const DISCARD_ON_INVALID_VALUE: ReadonlySet<string> = new Set(['id', 'title', 'msg'])
const VALUE_PATTERN = /^[A-Za-z0-9_.,+/=-]*$/u
const SEGMENT_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const APP_PATTERN = /^[A-Za-z0-9_.+-]{1,32}$/u
const PROGRESS_PATTERN = /^(?:\d{1,3})$/u
const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/u
// C0, DEL and C1 controls (newline and tab included) are refused in decoded text.
function containsControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      return true
    }
  }
  return false
}

function byteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8')
}

function decodeText(value: string, limit: { encoded: number; decoded: number }): string | null {
  if (value.length > limit.encoded || !BASE64_PATTERN.test(value) || value.length % 4 === 1) {
    return null
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length > limit.decoded) {
    return null
  }
  const decoded = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
  let text: string
  try {
    text = decoded.decode(bytes)
  } catch {
    return null
  }
  return containsControlCharacter(text) ? null : text
}

function isValidId(value: string): boolean {
  if (value.length === 0 || byteLength(value) > MAX_ID_BYTES) {
    return false
  }
  const segments = value.split('/')
  return (
    segments.length <= MAX_ID_SEGMENTS &&
    segments.every(
      segment => segment.length <= MAX_ID_SEGMENT_BYTES && SEGMENT_PATTERN.test(segment),
    )
  )
}

/**
 * Parses the body between `7501;` and ST. Returns `null` when the report must be ignored or
 * discarded whole (feature query, missing or unknown state, malformed id, bad text).
 */
export function parseProgramStatusReport(body: string): ProgramStatusReport | null {
  if (body.trim().startsWith('?')) {
    return null
  }
  const pairs = new Map<string, string>()
  for (const rawPair of body.split(':')) {
    const separator = rawPair.indexOf('=')
    if (separator <= 0) {
      continue
    }
    const key = rawPair.slice(0, separator).trim()
    const value = rawPair.slice(separator + 1).trim()
    if (byteLength(key) > MAX_KEY_BYTES || !KEY_PATTERN.test(key)) {
      continue
    }
    // Each known key validates its own value below; an invalid value is never dropped silently,
    // so a malformed id, title or msg discards the whole report instead of a partial one.
    if (!VALUE_PATTERN.test(value)) {
      if (DISCARD_ON_INVALID_VALUE.has(key)) {
        return null
      }
      continue
    }
    pairs.set(key, value)
  }

  const state = pairs.get('state')
  if (!state || !STATES.has(state)) {
    return null
  }

  const rawId = pairs.get('id')
  if (rawId !== undefined && !isValidId(rawId)) {
    return null
  }

  let title: string | null = null
  const rawTitle = pairs.get('title')
  if (rawTitle !== undefined) {
    title = decodeText(rawTitle, LIMITS.title)
    if (title === null) {
      return null
    }
  }
  let message: string | null = null
  const rawMessage = pairs.get('msg')
  if (rawMessage !== undefined) {
    message = decodeText(rawMessage, LIMITS.msg)
    if (message === null) {
      return null
    }
  }

  const rawKind = pairs.get('kind')
  const kind =
    state === 'blocked' && rawKind && KINDS.has(rawKind)
      ? (rawKind as ProgramStatusBlockedKind)
      : null
  const rawProgress = pairs.get('progress')
  const progressValue =
    rawProgress && PROGRESS_PATTERN.test(rawProgress) ? Number(rawProgress) : NaN
  const progress =
    (state === 'working' || state === 'blocked') && progressValue >= 0 && progressValue <= 100
      ? progressValue
      : null
  const rawApp = pairs.get('app')
  const app =
    rawApp && byteLength(rawApp) <= MAX_APP_BYTES && APP_PATTERN.test(rawApp) ? rawApp : null

  return {
    state: state as ProgramStatusState,
    id: rawId ?? null,
    kind,
    progress,
    app,
    title,
    message,
  }
}

/** Incremental, bounded scanner for one terminal's output stream. */
export class ProgramStatusScanner {
  private pending = ''

  /** Feeds a chunk of terminal output and returns the complete reports it finished. */
  feed(chunk: string): ProgramStatusReport[] {
    const reports: ProgramStatusReport[] = []
    const data = this.pending + chunk
    this.pending = ''
    let cursor = 0

    while (cursor < data.length) {
      const start = data.indexOf(OSC_PREFIX, cursor)
      if (start < 0) {
        // Keep only a tail that could still begin an introducer.
        this.pending = trailingIntroducerPrefix(data)
        return reports
      }
      const bodyStart = start + OSC_PREFIX.length
      const terminator = findTerminator(data, bodyStart)
      if (!terminator) {
        const partial = data.slice(start)
        this.pending = byteLength(partial) < PROGRAM_STATUS_MAX_SEQUENCE_BYTES ? partial : ''
        return reports
      }
      if (
        !terminator.aborted &&
        byteLength(data.slice(start, terminator.end)) <= PROGRAM_STATUS_MAX_SEQUENCE_BYTES
      ) {
        const report = parseProgramStatusReport(data.slice(bodyStart, terminator.index))
        if (report) {
          reports.push(report)
        }
      }
      cursor = terminator.end
    }
    return reports
  }

  reset(): void {
    this.pending = ''
  }
}

function findTerminator(
  data: string,
  from: number,
): { index: number; end: number; aborted: boolean } | null {
  for (let index = from; index < data.length; index += 1) {
    const character = data[index]
    if (character === BEL) {
      return { index, end: index + 1, aborted: false }
    }
    if (character === '\u001b') {
      if (index + 1 >= data.length) {
        return null
      }
      if (data[index + 1] === '\\') {
        return { index, end: index + ESC_ST.length, aborted: false }
      }
      // Another escape sequence interrupts the OSC string: drop it and rescan from here.
      return { index, end: index, aborted: true }
    }
  }
  return null
}

function trailingIntroducerPrefix(data: string): string {
  const max = Math.min(OSC_PREFIX.length - 1, data.length)
  for (let length = max; length > 0; length -= 1) {
    if (OSC_PREFIX.startsWith(data.slice(data.length - length))) {
      return data.slice(data.length - length)
    }
  }
  return ''
}
