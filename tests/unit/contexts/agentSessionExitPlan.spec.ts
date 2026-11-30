import { describe, expect, it } from 'vitest'
import { planAgentSessionExit } from '../../../src/contexts/agent/domain/agentRuntimeStatus'

const ENDED_AT = '2026-11-29T10:00:00.000Z'
const agent = (overrides: Record<string, unknown> = {}) => ({
  kind: 'agent',
  sessionId: 'session-1',
  status: 'running',
  ...overrides,
})
const exit = (overrides: Record<string, unknown> = {}) => ({
  sessionId: 'session-1',
  exitCode: 0,
  endedAt: ENDED_AT,
  ...overrides,
})

describe('planAgentSessionExit', () => {
  it.each(['running', 'standby', 'waiting', 'restoring', null, undefined])(
    'records the exit of an agent whose status is %s',
    status => {
      expect(planAgentSessionExit(agent({ status }), exit())).toEqual({
        status: 'exited',
        endedAt: ENDED_AT,
        exitCode: 0,
      })
    },
  )

  it('maps exit code 0 to exited and any other code to failed', () => {
    expect(planAgentSessionExit(agent(), exit({ exitCode: 0 }))?.status).toBe('exited')
    expect(planAgentSessionExit(agent(), exit({ exitCode: 3 }))).toEqual({
      status: 'failed',
      endedAt: ENDED_AT,
      exitCode: 3,
    })
    expect(planAgentSessionExit(agent(), exit({ exitCode: -1 }))?.status).toBe('failed')
  })

  it.each(['exited', 'failed', 'stopped'])('never rewrites a node already %s', status => {
    expect(planAgentSessionExit(agent({ status }), exit())).toBeNull()
  })

  it('refuses a node that is not an agent', () => {
    expect(planAgentSessionExit(agent({ kind: 'terminal' }), exit())).toBeNull()
    expect(planAgentSessionExit(agent({ kind: 'note' }), exit())).toBeNull()
  })

  it('refuses an exit of a session the node no longer holds', () => {
    expect(planAgentSessionExit(agent({ sessionId: 'session-2' }), exit())).toBeNull()
    expect(planAgentSessionExit(agent({ sessionId: null }), exit())).toBeNull()
  })

  it('never matches an empty session id, even against an empty node session', () => {
    expect(planAgentSessionExit(agent({ sessionId: '' }), exit({ sessionId: '' }))).toBeNull()
    expect(planAgentSessionExit(agent({ sessionId: null }), exit({ sessionId: '' }))).toBeNull()
  })
})
