// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import {
  commitTerminalGeometryForCurrentSession,
  useCommittedTerminalGeometry,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/useCommittedTerminalGeometry'
import { commitSettledTerminalNodeGeometry } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/syncTerminalNodeSize'
import {
  canWriteTerminalOutput,
  getTerminalGeometryCommitRequest,
  getTerminalGeometryFailureRecord,
  hasTerminalGeometryCommitFailed,
  registerTerminalGeometryAttach,
  waitForTerminalGeometryAttach,
} from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryCoordinator'

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/syncTerminalNodeSize',
  () => ({
    commitSettledTerminalNodeGeometry: vi.fn(),
    fitTerminalNodeToMeasuredSize: vi.fn(),
    refreshTerminalNodeSize: vi.fn(),
  }),
)

const commitSettledMock = vi.mocked(commitSettledTerminalNodeGeometry)

function deferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = () => act(async () => new Promise<void>(resolve => setTimeout(resolve, 0)))

function setup(sessionId = 'session-a') {
  const terminal = { cols: 80, rows: 24 } as never
  const params = {
    terminalRef: { current: terminal },
    fitAddonRef: { current: null },
    containerRef: { current: null },
    isPointerResizingRef: { current: false },
    lastCommittedPtySizeRef: { current: { cols: 80, rows: 24 } },
    suppressPtyResizeRef: { current: false },
    latestSessionIdRef: { current: sessionId },
    sessionId,
    scheduleWebglCanvasTransformCleanup: vi.fn(),
  }
  return { terminal, params }
}

describe('geometry commits wait for their session attach (#900)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    commitSettledMock.mockResolvedValue({ cols: 80, rows: 24, changed: false } as never)
  })

  it('waits for the attach, takes no revision meanwhile, then sends once', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    await flush()

    expect(commitSettledMock).not.toHaveBeenCalled()
    expect(canWriteTerminalOutput(terminal)).toBe(true)
    expect(getTerminalGeometryCommitRequest(terminal, 1)).toBeNull()

    attach.resolve()
    await commit
    expect(commitSettledMock).toHaveBeenCalledTimes(1)
  })

  it('collapses several requests made during the wait into one send', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)
    const { result } = renderHook(() => useCommittedTerminalGeometry(params))

    act(() => {
      result.current('appearance_commit')
      result.current('frame_commit')
      result.current('appearance_commit')
    })
    await flush()
    expect(commitSettledMock).not.toHaveBeenCalled()

    attach.resolve()
    await flush()
    await flush()
    expect(commitSettledMock).toHaveBeenCalledTimes(1)

    act(() => result.current('frame_commit'))
    await flush()
    expect(commitSettledMock).toHaveBeenCalledTimes(2)
  })

  it('drops the commit without a failure record when the attach rejects', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    attach.reject(new Error('attach failed'))
    await commit

    expect(commitSettledMock).not.toHaveBeenCalled()
    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
    expect(hasTerminalGeometryCommitFailed(terminal)).toBe(false)
    expect(canWriteTerminalOutput(terminal)).toBe(true)
  })

  it('drops the commit when the session changed during the wait', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    params.latestSessionIdRef.current = 'session-b'
    attach.resolve()
    await commit

    expect(commitSettledMock).not.toHaveBeenCalled()
    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
  })

  // Reverses the earlier "drops a later commit too" test: a rejected attach must not stick, or a
  // client that re-attaches without a renderer promise (Web reconnect) could never resize again.
  it('sends a later commit after a rejected attach', async () => {
    const { terminal, params } = setup()
    registerTerminalGeometryAttach(
      terminal,
      'session-a',
      Promise.reject(new Error('attach failed')),
    )
    await flush()

    await commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    expect(commitSettledMock).toHaveBeenCalledTimes(1)
  })

  it('keeps a newer registration when an older attach rejects afterwards', async () => {
    const { terminal, params } = setup()
    const older = deferred()
    const newer = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', older.promise)
    registerTerminalGeometryAttach(terminal, 'session-a', newer.promise)
    older.reject(new Error('old attach failed'))
    await flush()

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    await flush()
    expect(commitSettledMock).not.toHaveBeenCalled()

    newer.resolve()
    await commit
    expect(commitSettledMock).toHaveBeenCalledTimes(1)
  })

  it('drops the commit when resize was suppressed during the wait', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    params.suppressPtyResizeRef.current = true
    attach.resolve()
    await commit

    expect(commitSettledMock).not.toHaveBeenCalled()
    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
  })

  it('drops the commit when the terminal was replaced during the wait', async () => {
    const { terminal, params } = setup()
    const attach = deferred()
    registerTerminalGeometryAttach(terminal, 'session-a', attach.promise)

    const commit = commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    params.terminalRef.current = { cols: 80, rows: 24 } as never
    attach.resolve()
    await commit

    expect(commitSettledMock).not.toHaveBeenCalled()
    expect(getTerminalGeometryFailureRecord(terminal)).toBeNull()
  })

  it('passes at once for an already attached session', async () => {
    const { terminal, params } = setup()
    registerTerminalGeometryAttach(terminal, 'session-a', Promise.resolve())
    await flush()

    await commitTerminalGeometryForCurrentSession(params, 'appearance_commit')
    expect(commitSettledMock).toHaveBeenCalledTimes(1)
  })

  it('keys the gate by session: another session on the same terminal is not held', async () => {
    const { terminal } = setup()
    registerTerminalGeometryAttach(terminal, 'old-session', new Promise(() => undefined))

    await expect(waitForTerminalGeometryAttach(terminal, 'new-session')).resolves.toBe('attached')
  })
})
