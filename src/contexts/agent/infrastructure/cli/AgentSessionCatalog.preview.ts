import fs from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'

const JSONL_SCAN_CHUNK_BYTES = 4096
const JSONL_SCAN_MAX_BYTES = 64 * 1024
const SESSION_PREVIEW_MAX_CHARS = 160

function truncatePreview(value: string): string {
  if (value.length <= SESSION_PREVIEW_MAX_CHARS) {
    return value
  }

  return `${value.slice(0, SESSION_PREVIEW_MAX_CHARS - 3).trimEnd()}...`
}

export function normalizeSessionPreview(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized.length === 0) {
    return null
  }

  return truncatePreview(normalized)
}

function extractTextFromContentArray(content: unknown): string | null {
  if (!Array.isArray(content)) {
    return null
  }

  const parts: string[] = []

  for (const item of content) {
    if (!item || typeof item !== 'object') {
      continue
    }

    const record = item as { type?: unknown; text?: unknown }
    if (
      (record.type === 'input_text' || record.type === 'text') &&
      typeof record.text === 'string'
    ) {
      parts.push(record.text)
    }
  }

  return normalizeSessionPreview(parts.join(' '))
}

export function extractTextFromMessageContent(content: unknown): string | null {
  if (typeof content === 'string') {
    return normalizeSessionPreview(content)
  }

  return extractTextFromContentArray(content)
}

function looksLikeCodexBootstrapPrompt(preview: string): boolean {
  return (
    preview.startsWith('# AGENTS.md instructions for ') ||
    preview.startsWith('<environment_context>') ||
    (preview.includes('AGENTS.md instructions') && preview.includes('<environment_context>'))
  )
}

export function parseCodexFirstUserPreview(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') {
    return null
  }

  const record = parsed as {
    type?: unknown
    role?: unknown
    content?: unknown
    payload?: {
      type?: unknown
      role?: unknown
      content?: unknown
    }
  }

  let content: unknown = null

  if (record.type === 'message' && record.role === 'user') {
    content = record.content
  } else if (record.type === 'response_item') {
    const payload = record.payload
    if (payload?.type === 'message' && payload.role === 'user') {
      content = payload.content
    }
  }

  if (content === null) {
    return null
  }

  const preview = extractTextFromMessageContent(content)
  if (!preview || looksLikeCodexBootstrapPrompt(preview)) {
    return null
  }

  return preview
}

// Rows Claude Code writes on the user's behalf start with one of these tags: local commands
// and their output, `!` shell escapes, background-task notifications. Claude Code's own session
// list skips them; older transcripts carry no structured marker for them.
const CLAUDE_GENERATED_PROMPT_TAG =
  /^<(?:local-command-caveat|local-command-stdout|local-command-stderr|command-name|command-message|command-args|bash-input|bash-stdout|bash-stderr|task-notification|system-reminder)>/u

export function parseClaudeFirstUserPreview(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') {
    return null
  }

  const record = parsed as {
    type?: unknown
    isMeta?: unknown
    isCompactSummary?: unknown
    promptSource?: unknown
    content?: unknown
    message?: {
      role?: unknown
      content?: unknown
    }
  }

  if (
    record.type !== 'user' ||
    record.isMeta === true ||
    record.isCompactSummary === true ||
    record.promptSource === 'system'
  ) {
    return null
  }

  const preview =
    extractTextFromMessageContent(record.content) ??
    extractTextFromMessageContent(record.message?.content)
  return preview && !CLAUDE_GENERATED_PROMPT_TAG.test(preview) ? preview : null
}

export function parseGeminiFirstUserPreview(parsed: unknown): string | null {
  if (!parsed || typeof parsed !== 'object') {
    return null
  }

  const record = parsed as {
    messages?: Array<{
      type?: unknown
      role?: unknown
      content?: unknown
      parts?: unknown
    }>
  }

  if (!Array.isArray(record.messages)) {
    return null
  }

  for (const message of record.messages) {
    if (!message || typeof message !== 'object') {
      continue
    }

    const raw =
      typeof message.type === 'string'
        ? message.type
        : typeof message.role === 'string'
          ? message.role
          : null
    const role = raw ? raw.trim().toLowerCase() : ''

    if (role !== 'user' && role !== 'human') {
      continue
    }

    return (
      extractTextFromMessageContent(message.content) ?? extractTextFromMessageContent(message.parts)
    )
  }

  return null
}

export async function readFirstMatchingJsonlValue<T>(
  filePath: string,
  match: (parsed: unknown) => T | null,
  maxBytes: number = JSONL_SCAN_MAX_BYTES,
): Promise<T | null> {
  let handle: Awaited<ReturnType<typeof fs.open>> | null = null

  try {
    handle = await fs.open(filePath, 'r')
    const decoder = new StringDecoder('utf8')
    const buffer = Buffer.allocUnsafe(JSONL_SCAN_CHUNK_BYTES)
    let bytesReadTotal = 0
    let remainder = ''

    while (bytesReadTotal < maxBytes) {
      const bytesToRead = Math.min(buffer.length, maxBytes - bytesReadTotal)
      const { bytesRead } = await handle.read(buffer, 0, bytesToRead, null)
      if (bytesRead <= 0) {
        break
      }

      bytesReadTotal += bytesRead
      const merged = `${remainder}${decoder.write(buffer.subarray(0, bytesRead))}`
      const lines = merged.split('\n')
      remainder = lines.pop() ?? ''

      for (const line of lines) {
        const trimmed = line.trim()
        if (trimmed.length === 0) {
          continue
        }

        try {
          const matched = match(JSON.parse(trimmed))
          if (matched !== null) {
            return matched
          }
        } catch {
          // Ignore malformed or irrelevant lines and continue scanning.
        }
      }
    }

    if (bytesReadTotal >= maxBytes) {
      return null
    }

    const finalLine = `${remainder}${decoder.end()}`.trim()
    if (finalLine.length === 0) {
      return null
    }

    try {
      return match(JSON.parse(finalLine))
    } catch {
      return null
    }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
