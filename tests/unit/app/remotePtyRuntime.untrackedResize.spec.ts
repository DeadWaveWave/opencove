// @vitest-environment node

import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  webContents: {
    fromId: vi.fn(() => null),
    getAllWebContents: vi.fn(() => []),
  },
}))

import { createRemotePtyRuntime } from '../../../src/app/main/controlSurface/remote/remotePtyRuntime'

describe('remote PTY runtime resize for an untracked session', () => {
  // Characterization (#900): pins today's behaviour, it is not a statement of the wanted one.
  // A session only the Worker knows (restored, not yet attached by this Desktop) is not tracked, so
  // a geometry commit rejects at once, before any socket is opened. The IPC layer turns this plain
  // Error into OpenCoveAppError('terminal.resize_failed').
  it('characterization: rejects with "not tracked" and never opens the socket', async () => {
    const endpointResolver = vi.fn(async () => null)
    const runtime = createRemotePtyRuntime({ endpointResolver })

    try {
      await expect(
        runtime.resize({
          sessionId: 'worker-only-session',
          cols: 61,
          rows: 30,
          reason: 'appearance_commit',
          operationId: 'op-1',
        }),
      ).rejects.toThrow('PTY session is not tracked: worker-only-session')
      expect(endpointResolver).not.toHaveBeenCalled()
    } finally {
      runtime.dispose()
    }
  })
})
