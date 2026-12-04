import { describe, expect, it, vi } from 'vitest'

const repositoryFactory = vi.hoisted(() => vi.fn())

vi.mock(
  '../../../src/contexts/terminal/infrastructure/recovery/createSqliteTerminalRecoveryRepository',
  () => ({ createSqliteTerminalRecoveryRepository: repositoryFactory }),
)

import { createControlSurfaceTerminalRecoveryRuntime } from '../../../src/app/main/controlSurface/terminalRecovery/controlSurfaceTerminalRecoveryRuntime'
import type { MultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'
import type { TerminalRecoveryRecord } from '../../../src/contexts/terminal/domain/recovery/terminalRecovery'

const NOW = '2026-07-10T00:00:00.000Z'

function recordWith(checkpoint: TerminalRecoveryRecord['checkpoint']): TerminalRecoveryRecord {
  return {
    nodeId: 'node-1',
    formatVersion: 1,
    generation: 1,
    binding: {
      sessionId: 'home-session-1',
      runtimeEpoch: 'node-1:1',
      route: {
        kind: 'remote',
        homeWorkerInstanceId: 'old-home-worker',
        endpointId: 'endpoint-1',
        remoteSessionId: 'remote-session-1',
        targetWorkerInstanceId: 'remote-worker-1',
      },
    },
    archivedEpochs: [],
    historyTruncated: false,
    checkpoint,
    rawTail: '',
    rawTruncated: false,
    checksum: null,
    updatedAt: NOW,
  }
}

async function restoreAndReadRegisteredSize(
  record: TerminalRecoveryRecord,
  fallbackGeometry: { cols: number; rows: number },
  remoteSnapshotSize: { cols: number; rows: number } | null = null,
): Promise<{ cols: number; rows: number }> {
  repositoryFactory.mockResolvedValue({
    read: vi.fn(async () => record),
    reserve: vi.fn(async () => ({ ok: true, record })),
    bind: vi.fn(async () => ({ ok: true, record })),
    commit: vi.fn(async () => ({ ok: true, record })),
    dispose: vi.fn(),
  })
  const remoteSession = {
    sessionId: 'remote-session-1',
    kind: 'terminal' as const,
    startedAt: NOW,
    cwd: '/remote/workspace',
    command: 'shell',
    args: [],
    status: 'running' as const,
    exitCode: null,
    seq: 8,
    earliestSeq: 1,
    controller: null,
  }
  const ptyRuntime = {
    restoreRemoteSession: vi.fn(
      async (input: Parameters<MultiEndpointPtyRuntime['restoreRemoteSession']>[0]) => {
        // Without a size the Remote Hub reported no presentation snapshot.
        const snapshot = remoteSnapshotSize
          ? {
              sessionId: 'remote-session-1',
              epoch: 1,
              appliedSeq: 8,
              presentationRevision: 2,
              ...remoteSnapshotSize,
              geometryRevision: 1,
              bufferKind: 'normal' as const,
              cursor: { x: 0, y: 0 },
              title: null,
              serializedScreen: 'REMOTE_SCREEN',
            }
          : null
        await input.beforeAttach?.(remoteSession, snapshot, () => undefined)
        return remoteSession
      },
    ),
  } as unknown as MultiEndpointPtyRuntime
  const registerSessionMetadata = vi.fn()
  const ptyStreamService = {
    hub: {
      registerSessionMetadata,
      restoreSessionPresentationBaseline: vi.fn(async () => undefined),
      forgetSession: vi.fn(),
      isSessionActive: vi.fn(() => true),
    },
    instanceId: 'new-home-worker',
    setRecoveryOwner: vi.fn(),
  } as unknown as PtyStreamService
  const runtime = createControlSurfaceTerminalRecoveryRuntime({
    enabled: true,
    userDataPath: '/tmp/opencove-recovery-fallback-geometry',
    getPersistenceStore: vi.fn(async () => ({}) as never),
    ptyRuntime,
    ptyStreamService,
  })

  try {
    await runtime
      .restoreTerminalSession({ nodeId: 'node-1', sessionId: 'home-session-1', fallbackGeometry })
      .catch(() => undefined)
  } finally {
    await runtime.dispose()
  }

  const registered = registerSessionMetadata.mock.calls[0]?.[0] as
    | { cols: number; rows: number }
    | undefined
  if (!registered) {
    throw new Error('registerSessionMetadata was not called')
  }
  return { cols: registered.cols, rows: registered.rows }
}

describe('remote terminal recovery restore size without a snapshot (#905)', () => {
  it('registers the caller-resolved fallback instead of 80 x 24 when there is no checkpoint', async () => {
    await expect(
      restoreAndReadRegisteredSize(recordWith(null), { cols: 63, rows: 44 }),
    ).resolves.toEqual({
      cols: 63,
      rows: 44,
    })
  })

  it('still prefers the checkpoint size over the fallback', async () => {
    const checkpoint = {
      checkpointRevision: 1,
      appliedSeq: 5,
      presentationRevision: 1,
      cols: 120,
      rows: 40,
      geometryRevision: 1,
      bufferKind: 'normal' as const,
      cursor: { x: 0, y: 0 },
      title: null,
      serializedScreen: 'SCREEN',
      downstreamReplayCursor: 5,
    }
    await expect(
      restoreAndReadRegisteredSize(recordWith(checkpoint), { cols: 63, rows: 44 }),
    ).resolves.toEqual({ cols: 120, rows: 40 })
  })

  it('prefers the remote presentation snapshot size over both the checkpoint and the fallback', async () => {
    const checkpoint = {
      checkpointRevision: 1,
      appliedSeq: 5,
      presentationRevision: 1,
      cols: 120,
      rows: 40,
      geometryRevision: 1,
      bufferKind: 'normal' as const,
      cursor: { x: 0, y: 0 },
      title: null,
      serializedScreen: 'SCREEN',
      downstreamReplayCursor: 5,
    }
    await expect(
      restoreAndReadRegisteredSize(
        recordWith(checkpoint),
        { cols: 63, rows: 44 },
        { cols: 91, rows: 27 },
      ),
    ).resolves.toEqual({ cols: 91, rows: 27 })
  })
})
