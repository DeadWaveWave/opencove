import { describe, expect, it } from 'vitest'
import {
  isNodeSessionLive,
  sessionMayBeLive,
} from '../../../src/contexts/workspace/application/nodeControl/nodeSessionLive'
import type { NodeControlTerminalRunObserver } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

const endedAt = '2026-01-01T00:00:00.000Z'

function observer(status: 'running' | 'exited' | 'absent'): NodeControlTerminalRunObserver {
  return () => ({
    session: { status, exitCode: status === 'exited' ? 0 : null },
    command: null,
  })
}

const terminal = (fields: { endedAt?: string | null; exitCode?: number | null } = {}) => ({
  id: 'node-123',
  kind: 'terminal' as const,
  sessionId: 'session-123',
  status: null,
  endedAt: fields.endedAt ?? null,
  exitCode: fields.exitCode ?? null,
})

const agent = (status: string | null, endedAtValue: string | null = null) => ({
  id: 'node-123',
  kind: 'agent' as const,
  sessionId: 'session-123',
  status: status as never,
  endedAt: endedAtValue,
  exitCode: null,
})

describe('one reading of a recorded terminal end', () => {
  it('a stopped terminal (ended, no exit code of its own) is not live once the runtime forgot it', () => {
    const stopped = terminal({ endedAt, exitCode: null })
    expect(sessionMayBeLive(stopped, observer('absent'))).toBe(false)
    expect(sessionMayBeLive(stopped)).toBe(false)
    expect(isNodeSessionLive(stopped, observer('absent'))).toBe(false)
    expect(isNodeSessionLive(stopped)).toBe(false)
  })

  it('a terminal that exited with a code is not live once the runtime forgot it', () => {
    const exited = terminal({ endedAt, exitCode: 2 })
    expect(sessionMayBeLive(exited, observer('absent'))).toBe(false)
    expect(isNodeSessionLive(exited, observer('absent'))).toBe(false)
  })

  it('a terminal with no recorded end counts as live for authorization while the runtime cannot say', () => {
    expect(sessionMayBeLive(terminal(), observer('absent'))).toBe(true)
    expect(sessionMayBeLive(terminal())).toBe(true)
  })

  it('the runtime wins for authorization: running is live, exited is ended', () => {
    expect(sessionMayBeLive(terminal({ endedAt, exitCode: null }), observer('running'))).toBe(true)
    expect(sessionMayBeLive(terminal(), observer('exited'))).toBe(false)
  })

  it('an agent reads its saved status the same way in both', () => {
    expect(sessionMayBeLive(agent('stopped'), observer('absent'))).toBe(false)
    expect(isNodeSessionLive(agent('stopped'))).toBe(false)
    expect(sessionMayBeLive(agent('running'), observer('absent'))).toBe(true)
    expect(isNodeSessionLive(agent('running'))).toBe(true)
    expect(sessionMayBeLive(agent(null, endedAt), observer('absent'))).toBe(false)
    expect(isNodeSessionLive(agent(null, endedAt))).toBe(false)
  })
})
