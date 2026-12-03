import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import {
  beginTerminalGeometryCommit,
  getTerminalGeometryCommitRequest,
  getTerminalGeometryFailureRecord,
  markTerminalGeometryAccepted,
  markTerminalGeometryCommitFailed,
  markTerminalGeometryCommitSettled,
  noteTerminalGeometryCommitRequest,
  recordTerminalGeometryCommitResult,
  resetTerminalGeometryRevisionDomain,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryCoordinator'

function createTerminal(): Terminal {
  return {} as Terminal
}

describe('terminal geometry coordinator revision domains', () => {
  it('adopts a lower authoritative revision after a Worker geometry domain is rebuilt', () => {
    const terminal = createTerminal()
    markTerminalGeometryAccepted(terminal, 9)
    const staleDomainRequest = beginTerminalGeometryCommit(terminal)
    const staleOperation = getTerminalGeometryCommitRequest(terminal, staleDomainRequest)

    expect(staleOperation?.baseGeometryRevision).toBe(9)
    expect(
      recordTerminalGeometryCommitResult(terminal, staleDomainRequest, {
        sessionId: 'session-restored',
        operationId: staleOperation!.operationId,
        status: 'superseded',
        changed: false,
        geometry: { cols: 80, rows: 24, revision: 1 },
        authority: { role: 'controller', epoch: 1 },
      }),
    ).toBe(true)
    markTerminalGeometryCommitSettled(terminal, staleDomainRequest)

    const restoredDomainRequest = beginTerminalGeometryCommit(terminal)
    expect(
      getTerminalGeometryCommitRequest(terminal, restoredDomainRequest)?.baseGeometryRevision,
    ).toBe(1)
  })

  it('resets CAS to an explicitly authoritative null revision', () => {
    const terminal = createTerminal()
    markTerminalGeometryAccepted(terminal, 9)
    resetTerminalGeometryRevisionDomain(terminal)

    const revision = beginTerminalGeometryCommit(terminal)
    expect(getTerminalGeometryCommitRequest(terminal, revision)?.baseGeometryRevision).toBeNull()
  })

  it('does not let a late baseline snapshot roll back a newer live geometry revision', () => {
    const terminal = createTerminal()
    markTerminalGeometryAccepted(terminal, 7)

    markTerminalGeometryAccepted(terminal, 2)

    const revision = beginTerminalGeometryCommit(terminal)
    expect(getTerminalGeometryCommitRequest(terminal, revision)?.baseGeometryRevision).toBe(7)
  })

  it('rejects a lower correlated revision while authority remains in the same domain', () => {
    const terminal = createTerminal()
    markTerminalGeometryAccepted(terminal, 9)
    const seedRevision = beginTerminalGeometryCommit(terminal)
    const seedOperation = getTerminalGeometryCommitRequest(terminal, seedRevision)!
    recordTerminalGeometryCommitResult(terminal, seedRevision, {
      sessionId: 'session-current',
      operationId: seedOperation.operationId,
      status: 'accepted',
      changed: false,
      geometry: { cols: 100, rows: 30, revision: 9 },
      authority: { role: 'controller', epoch: 3 },
    })
    markTerminalGeometryCommitSettled(terminal, seedRevision)
    const staleRevision = beginTerminalGeometryCommit(terminal)
    const staleOperation = getTerminalGeometryCommitRequest(terminal, staleRevision)!
    recordTerminalGeometryCommitResult(terminal, staleRevision, {
      sessionId: 'session-current',
      operationId: staleOperation.operationId,
      status: 'superseded',
      changed: false,
      geometry: { cols: 80, rows: 24, revision: 1 },
      authority: { role: 'controller', epoch: 3 },
    })
    markTerminalGeometryCommitSettled(terminal, staleRevision)

    const nextRevision = beginTerminalGeometryCommit(terminal)
    expect(getTerminalGeometryCommitRequest(terminal, nextRevision)?.baseGeometryRevision).toBe(9)
  })
})

describe('terminal geometry coordinator failure record (#712)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  function failCommit(
    terminal: Terminal,
    options: { status?: 'runtime_failed'; error?: Error } = {},
  ): number {
    const revision = beginTerminalGeometryCommit(terminal)
    noteTerminalGeometryCommitRequest(terminal, revision, {
      cols: 68,
      rows: 44,
      reason: 'frame_commit',
    })
    if (options.status) {
      const operation = getTerminalGeometryCommitRequest(terminal, revision)!
      recordTerminalGeometryCommitResult(terminal, revision, {
        sessionId: 'session',
        operationId: operation.operationId,
        status: options.status,
        changed: false,
        geometry: { cols: 68, rows: 44, revision: 3 },
        authority: { role: 'controller', epoch: 1 },
      })
    }
    markTerminalGeometryCommitFailed(terminal, revision, { error: options.error })
    return revision
  }

  function acceptCommit(terminal: Terminal): void {
    const revision = beginTerminalGeometryCommit(terminal)
    const operation = getTerminalGeometryCommitRequest(terminal, revision)!
    recordTerminalGeometryCommitResult(terminal, revision, {
      sessionId: 'session',
      operationId: operation.operationId,
      status: 'accepted',
      changed: true,
      geometry: { cols: 68, rows: 44, revision: 4 },
      authority: { role: 'controller', epoch: 1 },
    })
    markTerminalGeometryCommitSettled(terminal, revision)
  }

  it('has no record until a commit fails', () => {
    expect(getTerminalGeometryFailureRecord(createTerminal())).toBeNull()
  })

  it('records the reason, the requested size and the error name, with the time since the domain began', () => {
    vi.useFakeTimers()
    const terminal = createTerminal()
    markTerminalGeometryAccepted(terminal, 1)
    vi.advanceTimersByTime(1500)

    failCommit(terminal, { error: new TypeError('boom') })

    expect(getTerminalGeometryFailureRecord(terminal)).toEqual({
      reason: 'frame_commit',
      cols: 68,
      rows: 44,
      outcome: { kind: 'error', name: 'TypeError' },
      sinceDomainStartMs: 1500,
    })
  })

  it('records the result status as the outcome when Main answered but did not confirm', () => {
    const terminal = createTerminal()

    failCommit(terminal, { status: 'runtime_failed', error: new Error('not confirmed') })

    expect(getTerminalGeometryFailureRecord(terminal)?.outcome).toEqual({
      kind: 'result',
      status: 'runtime_failed',
    })
  })

  it('clears the record when a later commit is accepted, on the transition that clears failed', () => {
    const terminal = createTerminal()
    failCommit(terminal)

    acceptCommit(terminal)

    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
  })

  it('clears the record when the geometry domain resets and restarts the clock', () => {
    vi.useFakeTimers()
    const terminal = createTerminal()
    failCommit(terminal)

    vi.advanceTimersByTime(900)
    resetTerminalGeometryRevisionDomain(terminal)
    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()

    vi.advanceTimersByTime(250)
    failCommit(terminal)
    expect(getTerminalGeometryFailureRecord(terminal)?.sinceDomainStartMs).toBe(250)
  })

  it('keeps the record when a commit that is no longer current settles or reports', () => {
    const terminal = createTerminal()
    const staleRevision = beginTerminalGeometryCommit(terminal)
    const staleOperation = getTerminalGeometryCommitRequest(terminal, staleRevision)!
    failCommit(terminal)
    const failed = getTerminalGeometryFailureRecord(terminal)
    expect(failed).not.toBeNull()

    markTerminalGeometryCommitSettled(terminal, staleRevision)
    expect(
      recordTerminalGeometryCommitResult(terminal, staleRevision, {
        sessionId: 'session',
        operationId: staleOperation.operationId,
        status: 'accepted',
        changed: true,
        geometry: { cols: 80, rows: 24, revision: 9 },
        authority: { role: 'controller', epoch: 1 },
      }),
    ).toBe(false)

    expect(getTerminalGeometryFailureRecord(terminal)).toEqual(failed)
  })

  it('ignores a failure reported for a commit that is not current', () => {
    const terminal = createTerminal()
    const staleRevision = beginTerminalGeometryCommit(terminal)
    beginTerminalGeometryCommit(terminal)

    markTerminalGeometryCommitFailed(terminal, staleRevision, { error: new Error('late') })

    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
  })
})
