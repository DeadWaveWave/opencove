import { describe, expect, it, vi } from 'vitest'
import { createRemotePtyRuntimeGeometryCoordinator } from '../../../src/app/main/controlSurface/remote/remotePtyRuntime.geometryCoordinator'

describe('remote PTY runtime geometry coordinator', () => {
  it('keeps renderer-to-home CAS and downstream authority on ACK requests', async () => {
    const coordinator = createRemotePtyRuntimeGeometryCoordinator()
    const send = vi.fn(async () => undefined)
    const pending = coordinator.resize({
      request: {
        sessionId: 'session-1',
        cols: 100,
        rows: 32,
        reason: 'frame_commit',
        operationId: 'operation-1',
        baseGeometryRevision: 4,
        authorityEpoch: 99,
      },
      authority: { role: 'controller', epoch: 3 },
      timeoutMs: 1_000,
      send,
    })
    await vi.waitFor(() => {
      expect(send).toHaveBeenCalledTimes(1)
    })
    expect(send).toHaveBeenCalledWith({
      type: 'resize',
      sessionId: 'session-1',
      cols: 100,
      rows: 32,
      reason: 'frame_commit',
      operationId: 'operation-1',
      baseGeometryRevision: 4,
      authorityEpoch: 3,
    })

    coordinator.handleResizeResult({
      sessionId: 'session-1',
      operationId: 'operation-1',
      status: 'accepted',
      changed: true,
      geometry: { cols: 100, rows: 32, revision: 5 },
      authority: { role: 'controller', epoch: 3 },
    })
    await expect(pending).resolves.toMatchObject({ status: 'accepted' })
  })
})
