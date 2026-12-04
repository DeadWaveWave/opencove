import { describe, expect, it, vi } from 'vitest'
import { PtyStreamHub } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamHub'
import type {
  ResizeTerminalInput,
  TerminalGeometryCommitResult,
} from '../../../src/shared/contracts/dto'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(resolvePromise => {
    resolve = resolvePromise
  })
  return { promise, resolve }
}

const accepted = (input: ResizeTerminalInput): TerminalGeometryCommitResult => ({
  sessionId: input.sessionId,
  operationId: input.operationId ?? 'runtime-operation',
  status: 'accepted',
  changed: true,
  geometry: { cols: input.cols, rows: input.rows, revision: null },
  authority: null,
})

function openSocket() {
  const sent: { type?: string; cols?: number; rows?: number }[] = []
  const ws = {
    OPEN: 1,
    readyState: 1,
    bufferedAmount: 0,
    send: vi.fn((raw: string) => sent.push(JSON.parse(raw))),
    close: vi.fn(),
  }
  return { ws: ws as never, sent }
}

function createHub(
  resize: (input: ResizeTerminalInput) => Promise<TerminalGeometryCommitResult>,
  onGeometryCommitted: (event: { sessionId: string; cols: number; rows: number }) => void,
) {
  const hub = new PtyStreamHub({
    replayWindowMaxBytes: 64_000,
    onGeometryCommitted,
    ptyRuntime: {
      spawnSession: vi.fn(),
      write: vi.fn(),
      resize: vi.fn(resize),
      kill: vi.fn(),
      onData: vi.fn(() => () => undefined),
      onExit: vi.fn(() => () => undefined),
    },
  })
  const socket = openSocket()
  hub.registerClient({ clientId: 'controller', kind: 'desktop', ws: socket.ws })
  const register = (sessionId: string) => {
    hub.registerSessionMetadata({
      sessionId,
      kind: 'terminal',
      startedAt: '2026-07-10T00:00:00.000Z',
      cwd: '/tmp',
      command: 'zsh',
      args: [],
      cols: 80,
      rows: 24,
    })
    hub.attach({ clientId: 'controller', sessionId, role: 'controller' })
  }
  return { hub, socket, register }
}

const resizeInput = (sessionId: string, cols = 120, rows = 40) => ({
  clientId: 'controller',
  sessionId,
  cols,
  rows,
  reason: 'frame_commit' as const,
  operationId: `op-${sessionId}`,
  baseGeometryRevision: null,
  authorityEpoch: 1,
})

describe('PtyStreamHub reports every committed geometry (#913)', () => {
  it('reports a normal commit once, with the committed size', async () => {
    const onGeometryCommitted = vi.fn()
    const { hub, register } = createHub(async input => accepted(input), onGeometryCommitted)
    register('session-1')

    await hub.resize(resizeInput('session-1'))

    expect(onGeometryCommitted.mock.calls).toEqual([
      [{ sessionId: 'session-1', cols: 120, rows: 40 }],
    ])
  })

  it('does not report a resize that changes nothing', async () => {
    const onGeometryCommitted = vi.fn()
    const { hub, register } = createHub(async input => accepted(input), onGeometryCommitted)
    register('session-1')

    await hub.resize(resizeInput('session-1', 80, 24))

    expect(onGeometryCommitted).not.toHaveBeenCalled()
  })

  it('does not report a resize that was rejected for authority', async () => {
    const onGeometryCommitted = vi.fn()
    const runtime = vi.fn(async (input: ResizeTerminalInput) => accepted(input))
    const { hub, register } = createHub(runtime, onGeometryCommitted)
    register('session-1')
    hub.registerClient({ clientId: 'viewer', kind: 'web', ws: openSocket().ws })
    hub.attach({ clientId: 'viewer', sessionId: 'session-1', role: 'viewer' })

    const notController = await hub.resize({ ...resizeInput('session-1'), clientId: 'viewer' })
    const stale = await hub.resize({ ...resizeInput('session-1'), authorityEpoch: 99 })

    expect(notController.status).toBe('rejected_not_controller')
    expect(stale.status).toBe('rejected_stale_authority')
    expect(runtime).not.toHaveBeenCalled()
    expect(onGeometryCommitted).not.toHaveBeenCalled()
  })

  it('reports the canonical correction broadcast after the lease was lost', async () => {
    const first = deferred<TerminalGeometryCommitResult>()
    const resize = vi
      .fn<(input: ResizeTerminalInput) => Promise<TerminalGeometryCommitResult>>()
      .mockImplementationOnce(async () => await first.promise)
      .mockImplementation(async input => accepted(input))
    const onGeometryCommitted = vi.fn()
    const { hub, socket, register } = createHub(resize, onGeometryCommitted)
    register('session-1')

    const pending = hub.resize(resizeInput('session-1'))
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(1))
    hub.forgetSession('session-1')
    register('session-1')
    first.resolve(accepted(resize.mock.calls[0]![0]))
    await pending

    // The hub broadcast the canonical 80x24 (not the lost lease's 120x40), and reported the same.
    expect(socket.sent.filter(message => message.type === 'geometry')).toEqual([
      expect.objectContaining({ cols: 80, rows: 24 }),
    ])
    expect(onGeometryCommitted.mock.calls).toEqual([
      [{ sessionId: 'session-1', cols: 80, rows: 24 }],
    ])
  })

  it('reports the confirmed runtime geometry promoted when the correction is rejected', async () => {
    const first = deferred<TerminalGeometryCommitResult>()
    const resize = vi
      .fn<(input: ResizeTerminalInput) => Promise<TerminalGeometryCommitResult>>()
      .mockImplementationOnce(async () => await first.promise)
      .mockImplementation(async input => ({
        sessionId: input.sessionId,
        operationId: input.operationId ?? 'correction',
        status: 'runtime_failed',
        changed: false,
        geometry: null,
        authority: null,
      }))
    const onGeometryCommitted = vi.fn()
    const { hub, register } = createHub(resize, onGeometryCommitted)
    register('session-1')

    const pending = hub.resize(resizeInput('session-1'))
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(1))
    hub.forgetSession('session-1')
    register('session-1')
    first.resolve(accepted(resize.mock.calls[0]![0]))
    await pending

    expect(onGeometryCommitted.mock.calls).toEqual([
      [{ sessionId: 'session-1', cols: 120, rows: 40 }],
    ])
  })

  it('never lets a throwing observer break the resize or its broadcast', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    try {
      const onGeometryCommitted = vi.fn(() => {
        throw new Error('observer exploded')
      })
      const { hub, socket, register } = createHub(
        async input => accepted(input),
        onGeometryCommitted,
      )
      register('session-1')

      const result = await hub.resize(resizeInput('session-1'))

      expect(onGeometryCommitted).toHaveBeenCalledOnce()
      expect(result).toMatchObject({ status: 'accepted', changed: true })
      expect(socket.sent).toContainEqual(expect.objectContaining({ type: 'geometry', cols: 120 }))
      expect(String(stderr.mock.calls[0]?.[0])).toContain('observer exploded')
    } finally {
      stderr.mockRestore()
    }
  })
})
