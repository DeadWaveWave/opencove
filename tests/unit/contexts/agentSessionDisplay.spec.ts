import { describe, expect, it } from 'vitest'
import {
  formatAgentSessionRowTime,
  groupAgentSessionsByDay,
  toAgentSessionDisplaySummary,
  toShortDirectoryLabel,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/agentSessionDisplay'
import type { AgentSessionSummary } from '../../../src/shared/contracts/dto'

function createSummary(overrides: Partial<AgentSessionSummary>): AgentSessionSummary {
  return {
    sessionId: 'session-1',
    provider: 'codex',
    cwd: '/tmp/repo',
    title: null,
    preview: null,
    startedAt: '2026-04-29T00:00:00.000Z',
    updatedAt: '2026-04-29T00:10:00.000Z',
    source: 'codex-file',
    ...overrides,
  }
}

describe('toAgentSessionDisplaySummary', () => {
  it('prefers title and keeps session id as subtitle when preview is missing', () => {
    expect(
      toAgentSessionDisplaySummary(
        createSummary({
          title: 'Fix session UX',
        }),
      ),
    ).toEqual({
      title: 'Fix session UX',
      subtitle: 'session-1',
      identity: null,
    })
  })

  it('shows preview as subtitle and preserves session id as identity when title differs', () => {
    expect(
      toAgentSessionDisplaySummary(
        createSummary({
          title: 'Fix session UX',
          preview: 'Investigate why the picker is hard to scan',
        }),
      ),
    ).toEqual({
      title: 'Fix session UX',
      subtitle: 'Investigate why the picker is hard to scan',
      identity: 'session-1',
    })
  })

  it('deduplicates preview when it matches the title', () => {
    expect(
      toAgentSessionDisplaySummary(
        createSummary({
          title: 'Investigate session UX',
          preview: 'Investigate session UX',
        }),
      ),
    ).toEqual({
      title: 'Investigate session UX',
      subtitle: 'session-1',
      identity: null,
    })
  })

  it('uses preview as the main title when provider title is absent', () => {
    expect(
      toAgentSessionDisplaySummary(
        createSummary({
          preview: 'Reload the agent after changing env vars',
        }),
      ),
    ).toEqual({
      title: 'Reload the agent after changing env vars',
      subtitle: 'session-1',
      identity: null,
    })
  })

  it('falls back to session id when no semantic summary exists', () => {
    expect(toAgentSessionDisplaySummary(createSummary({}))).toEqual({
      title: 'session-1',
      subtitle: null,
      identity: null,
    })
  })
})

describe('session day grouping', () => {
  const now = new Date(2026, 11, 18, 15, 0)
  const at = (iso: Date | null, id: string): AgentSessionSummary => ({
    sessionId: id,
    provider: 'codex',
    cwd: '/repo',
    title: id,
    preview: null,
    startedAt: null,
    updatedAt: iso ? iso.toISOString() : null,
    source: 'codex-file',
  })

  it('splits sessions into today, yesterday and earlier, keeping order and dropping empty groups', () => {
    const groups = groupAgentSessionsByDay(
      [
        at(new Date(2026, 11, 18, 11, 58), 'a'),
        at(new Date(2026, 11, 18, 0, 5), 'b'),
        at(new Date(2026, 11, 17, 23, 59), 'c'),
        at(new Date(2026, 11, 10, 9, 0), 'd'),
        at(null, 'e'),
      ],
      now,
    )

    expect(groups.map(group => [group.key, group.sessions.map(s => s.sessionId)])).toEqual([
      ['today', ['a', 'b']],
      ['yesterday', ['c']],
      ['earlier', ['d', 'e']],
    ])
    expect(groupAgentSessionsByDay([at(new Date(2026, 11, 1), 'x')], now).map(g => g.key)).toEqual([
      'earlier',
    ])
  })

  it('shows the clock time within two days, a short date before that, and nothing when unknown', () => {
    expect(formatAgentSessionRowTime(at(new Date(2026, 11, 18, 9, 5), 'a'), now, 'en')).toBe(
      '09:05',
    )
    expect(formatAgentSessionRowTime(at(new Date(2026, 11, 17, 16, 30), 'b'), now, 'en')).toBe(
      '16:30',
    )
    expect(formatAgentSessionRowTime(at(new Date(2026, 11, 10, 9, 0), 'c'), now, 'en')).toBe(
      'Dec 10',
    )
    expect(formatAgentSessionRowTime(at(null, 'd'), now, 'en')).toBeNull()
  })

  it('shortens a directory to its last two segments', () => {
    expect(toShortDirectoryLabel('/home/me/repo/packages/app')).toBe('packages/app')
    expect(toShortDirectoryLabel('/repo')).toBe('/repo')
  })
})
