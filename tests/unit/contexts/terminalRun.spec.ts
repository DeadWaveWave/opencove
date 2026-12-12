import { describe, expect, it } from 'vitest'
import {
  decideTerminalSend,
  planTerminalSessionExit,
  resolveTerminalRun,
  type TerminalSendCaller,
} from '../../../src/contexts/terminal/domain/terminalRun'

const ENDED_AT = '2026-11-29T10:00:00.000Z'
const STARTED_AT = '2026-11-29T09:59:00.000Z'
const exit = { sessionId: 's-1', exitCode: 3, endedAt: ENDED_AT }

describe('planTerminalSessionExit', () => {
  it('records the exit of the terminal that holds the session', () => {
    expect(planTerminalSessionExit({ kind: 'terminal', sessionId: 's-1' }, exit)).toEqual({
      exitCode: 3,
      endedAt: ENDED_AT,
    })
  })

  it.each([
    ['an agent node', { kind: 'agent', sessionId: 's-1' }],
    ['a terminal holding another session', { kind: 'terminal', sessionId: 's-2' }],
    ['an unbound terminal', { kind: 'terminal', sessionId: null }],
    ['a terminal whose end is recorded', { kind: 'terminal', sessionId: 's-1', endedAt: ENDED_AT }],
  ])('ignores %s', (_label, node) => {
    expect(planTerminalSessionExit(node, exit)).toBeNull()
  })

  it('records a stopped session’s 0 as no exit code of its own (the durable stop)', () => {
    const node = { kind: 'terminal', sessionId: 's-1' }
    expect(planTerminalSessionExit(node, { ...exit, exitCode: 0, stopped: true })).toEqual({
      exitCode: null,
      endedAt: ENDED_AT,
    })
    expect(planTerminalSessionExit(node, { ...exit, stopped: true })).toEqual({
      exitCode: 3,
      endedAt: ENDED_AT,
    })
    expect(planTerminalSessionExit(node, { ...exit, exitCode: 0 })).toEqual({
      exitCode: 0,
      endedAt: ENDED_AT,
    })
  })

  it('never matches an empty session id', () => {
    expect(
      planTerminalSessionExit({ kind: 'terminal', sessionId: '' }, { ...exit, sessionId: '' }),
    ).toBeNull()
  })
})

describe('resolveTerminalRun', () => {
  const node = { sessionId: 's-1', startedAt: STARTED_AT, endedAt: null, exitCode: null }

  it('reports the recorded end even when the session is not observable', () => {
    expect(
      resolveTerminalRun({ ...node, endedAt: ENDED_AT, exitCode: 0 }, null, 'make test'),
    ).toEqual({
      state: 'exited',
      sessionId: 's-1',
      exitCode: 0,
      startedAt: STARTED_AT,
      endedAt: ENDED_AT,
      command: 'make test',
    })
  })

  it('never reports a stopped session’s 0 as a clean exit; a code of its own stays', () => {
    const stopped = { status: 'exited' as const, exitCode: 0, stopped: true }
    expect(resolveTerminalRun({ ...node, endedAt: ENDED_AT, exitCode: 0 }, stopped)).toMatchObject({
      state: 'exited',
      stopped: true,
      exitCode: null,
      endedAt: ENDED_AT,
    })
    expect(resolveTerminalRun(node, stopped)).toMatchObject({
      state: 'exited',
      stopped: true,
      exitCode: null,
    })
    expect(
      resolveTerminalRun({ ...node, endedAt: ENDED_AT, exitCode: 130 }, stopped),
    ).toMatchObject({ stopped: true, exitCode: 130 })
  })

  it('reports a recorded stop after a Worker restart: stopped, no exit code, never a clean 0', () => {
    const recorded = planTerminalSessionExit(
      { kind: 'terminal', sessionId: 's-1' },
      { ...exit, exitCode: 0, stopped: true },
    )!
    expect(resolveTerminalRun({ ...node, ...recorded }, null)).toEqual({
      state: 'exited',
      sessionId: 's-1',
      stopped: true,
      exitCode: null,
      startedAt: STARTED_AT,
      endedAt: ENDED_AT,
      command: null,
    })
  })

  it('reports running only for a session this Worker observes running', () => {
    expect(resolveTerminalRun(node, { status: 'running', exitCode: null }).state).toBe('running')
  })

  it('reports an observed exit whose durable write is still in flight', () => {
    expect(resolveTerminalRun(node, { status: 'exited', exitCode: 2 })).toMatchObject({
      state: 'exited',
      exitCode: 2,
      endedAt: null,
    })
  })

  it.each([
    ['absent after a Worker restart', { status: 'absent' as const, exitCode: null }],
    ['no observation at all', null],
  ])('reports unknown, never running, for a session that is %s', (_label, observation) => {
    expect(resolveTerminalRun(node, observation).state).toBe('unknown')
  })

  it('reports unknown for an unbound terminal', () => {
    expect(
      resolveTerminalRun({ ...node, sessionId: null }, { status: 'running', exitCode: null }),
    ).toMatchObject({ state: 'unknown', sessionId: null })
  })
})

describe('decideTerminalSend', () => {
  const bearer: TerminalSendCaller = { kind: 'bearer' }
  const grant = (createdTarget: boolean): TerminalSendCaller => ({
    kind: 'session-grant',
    nodeId: 'caller',
    createdTarget,
  })
  const plain = { nodeKind: 'terminal', sessionRunning: true, hostsAgent: false }
  const cases: [string, Parameters<typeof decideTerminalSend>[0], string][] = [
    [
      'a plain terminal created by the caller',
      { ...plain, caller: grant(true), targetIsCaller: false },
      'ok',
    ],
    [
      'a plain terminal created by a sibling',
      { ...plain, caller: grant(false), targetIsCaller: false },
      'not_created_by_caller',
    ],
    [
      'a plain terminal created by the user',
      { ...plain, caller: grant(false), targetIsCaller: false },
      'not_created_by_caller',
    ],
    [
      'the caller’s own terminal',
      { ...plain, caller: grant(true), targetIsCaller: true },
      'not_created_by_caller',
    ],
    [
      'a grant without a canvas node',
      {
        ...plain,
        caller: { kind: 'session-grant', nodeId: null, createdTarget: true },
        targetIsCaller: false,
      },
      'not_created_by_caller',
    ],
    [
      'a self-created terminal hosting an agent',
      { ...plain, hostsAgent: true, caller: grant(true), targetIsCaller: false },
      'hosts_agent',
    ],
    [
      'an agent node',
      { ...plain, nodeKind: 'agent', caller: grant(true), targetIsCaller: false },
      'not_terminal',
    ],
    [
      'a note',
      { ...plain, nodeKind: 'note', caller: bearer, targetIsCaller: false },
      'not_terminal',
    ],
    [
      'any plain terminal for a bearer caller',
      { ...plain, caller: bearer, targetIsCaller: false },
      'ok',
    ],
    [
      'a terminal hosting an agent for a bearer caller',
      { ...plain, hostsAgent: true, caller: bearer, targetIsCaller: false },
      'hosts_agent',
    ],
    [
      'an exited terminal',
      { ...plain, sessionRunning: false, caller: bearer, targetIsCaller: false },
      'not_running',
    ],
    [
      'an exited terminal the grant did not create (authority first)',
      { ...plain, sessionRunning: false, caller: grant(false), targetIsCaller: false },
      'not_created_by_caller',
    ],
  ]

  it.each(cases)('%s', (_label, input, expected) => {
    const decision = decideTerminalSend(input)
    expect(decision.ok ? 'ok' : decision.reason).toBe(expected)
  })
})
