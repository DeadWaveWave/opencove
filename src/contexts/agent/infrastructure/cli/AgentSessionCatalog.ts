import fs from 'node:fs/promises'
import { mapWithConcurrency } from '@shared/utils/mapWithConcurrency'
import { basename, extname, join, resolve } from 'node:path'
import type {
  AgentSessionSummary,
  ListAgentSessionsInput,
  ListAgentSessionsResult,
} from '@shared/contracts/dto'
import { resolveClaudeProjectDirectoryCandidateGroups } from '../ClaudeProjectPaths'
import { listFiles, parseTimestampMs } from './AgentSessionLocatorProviders.utils'
import { listOpenCodeSessions } from './AgentSessionCatalog.openCode'
import { listCodexSessions } from './AgentSessionCatalog.codex'
import { listPiSessions } from './AgentSessionCatalog.pi'
import { readSessionFileWithCache } from './AgentSessionCatalog.cache'
import type { AgentSessionTitleCacheStore } from './AgentSessionTitleCacheStore'
import { readClaudeFirstPrompt, readClaudeSessionTitle } from './AgentSessionCatalog.claudeTitle'
import { normalizeSessionPreview } from './AgentSessionCatalog.preview'
import {
  isNonNull,
  normalizeOptionalString,
  sortSessionSummaries,
  toIsoString,
} from './AgentSessionCatalog.shared'

const DEFAULT_AGENT_SESSION_LIMIT = 20
const MAX_AGENT_SESSION_LIMIT = 100

function normalizeLimit(limit: number | null | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_AGENT_SESSION_LIMIT
  }

  return Math.max(1, Math.min(MAX_AGENT_SESSION_LIMIT, Math.floor(limit)))
}

function normalizeSessionIdFromPath(filePath: string): string | null {
  if (extname(filePath) !== '.jsonl') {
    return null
  }

  return normalizeOptionalString(basename(filePath, '.jsonl'))
}

// Bump when the Claude title rules change: persisted titles from older rules are recomputed.
const CLAUDE_SESSION_TITLES_FORMAT = 2

interface ClaudeSessionTitles {
  format: typeof CLAUDE_SESSION_TITLES_FORMAT
  title: string | null
  preview: string | null
}

function toClaudeProjectDirs(cwd: string): string[] {
  return resolveClaudeProjectDirectoryCandidateGroups(cwd)[0] ?? []
}

async function listClaudeSessions(
  cwd: string,
  limit: number,
  titleCache?: AgentSessionTitleCacheStore,
): Promise<AgentSessionSummary[]> {
  const resolvedCwd = resolve(cwd)
  const projectDirs = toClaudeProjectDirs(resolvedCwd)
  const indexedSessions = (
    await Promise.all(
      projectDirs.map(async projectDir => {
        const indexPath = join(projectDir, 'sessions-index.json')
        const indexContents = await fs.readFile(indexPath, 'utf8').catch(() => null)
        if (!indexContents) {
          return []
        }

        try {
          const parsed = JSON.parse(indexContents) as {
            entries?: Array<{
              sessionId?: unknown
              projectPath?: unknown
              firstPrompt?: unknown
              created?: unknown
              modified?: unknown
              fileMtime?: unknown
            }>
          }

          return Array.isArray(parsed.entries)
            ? parsed.entries
                .map(entry => {
                  const sessionId = normalizeOptionalString(entry.sessionId)
                  const projectPath =
                    typeof entry.projectPath === 'string' ? resolve(entry.projectPath.trim()) : null

                  if (!sessionId || projectPath !== resolvedCwd) {
                    return null
                  }

                  const startedAtMs = parseTimestampMs(entry.created)
                  const updatedAtMs =
                    parseTimestampMs(entry.modified) ?? parseTimestampMs(entry.fileMtime)

                  const firstPrompt = normalizeSessionPreview(entry.firstPrompt)

                  return {
                    sessionId,
                    provider: 'claude-code' as const,
                    cwd: resolvedCwd,
                    title: firstPrompt,
                    preview: firstPrompt,
                    startedAt: toIsoString(startedAtMs),
                    updatedAt: toIsoString(updatedAtMs ?? startedAtMs),
                    source: 'claude-index' as const,
                  }
                })
                .filter(isNonNull)
            : []
        } catch {
          return []
        }
      }),
    )
  ).flat()

  if (indexedSessions.length > 0) {
    return sortSessionSummaries(indexedSessions, limit)
  }

  const files = (
    await Promise.all(
      projectDirs.map(async projectDir => {
        return (await listFiles(projectDir)).filter(filePath => filePath.endsWith('.jsonl'))
      }),
    )
  ).flat()
  if (files.length === 0) {
    return []
  }

  const sessions = (
    await mapWithConcurrency(files, 8, async filePath => {
      const sessionId = normalizeSessionIdFromPath(filePath)
      if (!sessionId) {
        return null
      }

      try {
        const stats = await fs.stat(filePath)
        const { title, preview } = await readSessionFileWithCache<ClaudeSessionTitles>(
          filePath,
          { mtimeMs: stats.mtimeMs, size: stats.size },
          async () => {
            // The first prompt sits at the head of the file; titles are re-appended at its tail.
            const [firstUserPreview, sessionTitle] = await Promise.all([
              readClaudeFirstPrompt(filePath, stats.size),
              readClaudeSessionTitle(filePath, stats.size, sessionId),
            ])
            return {
              format: CLAUDE_SESSION_TITLES_FORMAT,
              title: sessionTitle ?? firstUserPreview,
              preview: firstUserPreview,
            }
          },
          titleCache
            ? {
                store: titleCache,
                provider: 'claude-code',
                accepts: value =>
                  (value as Partial<ClaudeSessionTitles> | null)?.format ===
                  CLAUDE_SESSION_TITLES_FORMAT,
              }
            : undefined,
        )
        return {
          sessionId,
          provider: 'claude-code' as const,
          cwd: resolvedCwd,
          title,
          preview,
          startedAt: null,
          updatedAt: toIsoString(stats.mtimeMs),
          source: 'claude-jsonl' as const,
        }
      } catch {
        return null
      }
    })
  ).filter(isNonNull)

  return sortSessionSummaries(sessions, limit)
}

export async function listAgentSessions(
  input: ListAgentSessionsInput,
  options?: { titleCache?: AgentSessionTitleCacheStore },
): Promise<ListAgentSessionsResult> {
  const resolvedCwd = resolve(input.cwd)
  const limit = normalizeLimit(input.limit)
  const titleCache = options?.titleCache

  const sessions =
    input.provider === 'claude-code'
      ? await listClaudeSessions(resolvedCwd, limit, titleCache)
      : input.provider === 'codex'
        ? await listCodexSessions(resolvedCwd, limit, titleCache)
        : input.provider === 'opencode'
          ? await listOpenCodeSessions(resolvedCwd, limit)
          : input.provider === 'pi'
            ? await listPiSessions(resolvedCwd, limit, titleCache)
            : []

  return {
    provider: input.provider,
    cwd: resolvedCwd,
    sessions,
  }
}
