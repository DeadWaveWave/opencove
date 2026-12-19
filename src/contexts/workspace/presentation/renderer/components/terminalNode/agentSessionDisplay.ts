import type { AgentSessionSummary } from '@shared/contracts/dto'

export interface AgentSessionDisplaySummary {
  title: string
  subtitle: string | null
  identity: string | null
}

function normalizeDisplayText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

export function toAgentSessionDisplaySummary(
  summary: AgentSessionSummary,
): AgentSessionDisplaySummary {
  const title = normalizeDisplayText(summary.title)
  const preview = normalizeDisplayText(summary.preview)
  const sessionId = normalizeDisplayText(summary.sessionId)

  if (title) {
    const subtitle = preview && preview !== title ? preview : sessionId
    const identity = subtitle === sessionId ? null : sessionId

    return {
      title,
      subtitle,
      identity,
    }
  }

  if (preview) {
    return {
      title: preview,
      subtitle: sessionId,
      identity: null,
    }
  }

  return {
    title: summary.sessionId,
    subtitle: null,
    identity: null,
  }
}

export type AgentSessionDayGroupKey = 'today' | 'yesterday' | 'earlier'

export interface AgentSessionDayGroup {
  key: AgentSessionDayGroupKey
  sessions: AgentSessionSummary[]
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function parseSessionTime(summary: AgentSessionSummary): Date | null {
  const raw = summary.updatedAt ?? summary.startedAt
  if (!raw) {
    return null
  }

  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function resolveDayGroupKey(time: Date | null, now: Date): AgentSessionDayGroupKey {
  if (!time) {
    return 'earlier'
  }

  const today = startOfLocalDay(now)
  const day = startOfLocalDay(time)
  if (day >= today) {
    return 'today'
  }

  // The calendar day before, not 24 hours before: a day can be 23 or 25 hours long.
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime()
  return day >= yesterday ? 'yesterday' : 'earlier'
}

/**
 * Groups sessions by the local day they were last updated, keeping the input order inside each
 * group. Sessions without a usable time go to "earlier". Empty groups are omitted.
 */
export function groupAgentSessionsByDay(
  sessions: readonly AgentSessionSummary[],
  now: Date,
): AgentSessionDayGroup[] {
  const order: AgentSessionDayGroupKey[] = ['today', 'yesterday', 'earlier']
  const buckets = new Map<AgentSessionDayGroupKey, AgentSessionSummary[]>()

  for (const summary of sessions) {
    const key = resolveDayGroupKey(parseSessionTime(summary), now)
    const bucket = buckets.get(key) ?? []
    bucket.push(summary)
    buckets.set(key, bucket)
  }

  return order.flatMap(key => {
    const bucket = buckets.get(key)
    return bucket && bucket.length > 0 ? [{ key, sessions: bucket }] : []
  })
}

/**
 * The time shown at the end of a session row: the clock time for today and yesterday (the group
 * header already names the day), a short date otherwise, and `null` when the time is unknown.
 */
export function formatAgentSessionRowTime(
  summary: AgentSessionSummary,
  now: Date,
  locale: string,
): string | null {
  const time = parseSessionTime(summary)
  if (!time) {
    return null
  }

  if (resolveDayGroupKey(time, now) === 'earlier') {
    return new Intl.DateTimeFormat(locale, {
      ...(time.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
      month: 'short',
      day: 'numeric',
    }).format(time)
  }

  return new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(time)
}

/** The last two segments of a directory, enough to tell sibling worktrees apart in a row. */
export function toShortDirectoryLabel(directory: string): string {
  const segments = directory.split(/[\\/]+/).filter(segment => segment.length > 0)
  return segments.length <= 2 ? directory : segments.slice(-2).join('/')
}
