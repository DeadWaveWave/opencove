import { describe, expect, it, vi } from 'vitest'

const repositoryFactory = vi.hoisted(() => vi.fn())

vi.mock(
  '../../../src/contexts/terminal/infrastructure/recovery/createSqliteTerminalRecoveryRepository',
  () => ({ createSqliteTerminalRecoveryRepository: repositoryFactory }),
)

import { createControlSurfaceTerminalRecoveryRuntime } from '../../../src/app/main/controlSurface/terminalRecovery/controlSurfaceTerminalRecoveryRuntime'
import type { MultiEndpointPtyRuntime } from '../../../src/app/main/controlSurface/ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamService } from '../../../src/app/main/controlSurface/ptyStream/ptyStreamService'
import type { TerminalRecoveryOwner } from '../../../src/contexts/terminal/application/recovery/TerminalRecoveryOwner'
import type { NormalizedPersistedAppState } from '../../../src/platform/persistence/sqlite/normalize'
import {
  bindTerminalRecoveryRecord,
  commitTerminalRecoveryRecord,
  reserveTerminalRecoveryRecord,
  type TerminalRecoveryMutationResult,
  type TerminalRecoveryRecord,
} from '../../../src/contexts/terminal/domain/recovery/terminalRecovery'

const NOW = '2026-07-10T00:00:00.000Z'

function remoteRecord(index: number): TerminalRecoveryRecord {
  return {
    nodeId: `node-${index}`,
    formatVersion: 1,
    generation: 1,
    binding: {
      sessionId: `home-session-${index}`,
      runtimeEpoch: `node-${index}:1`,
      route: {
        kind: 'remote',
        homeWorkerInstanceId: 'old-home-worker',
        endpointId: 'endpoint-1',
        remoteSessionId: `remote-session-${index}`,
        targetWorkerInstanceId: 'remote-worker-1',
      },
    },
    archivedEpochs: [],
    historyTruncated: false,
    checkpoint: {
      checkpointRevision: 1,
      appliedSeq: 5,
      presentationRevision: 1,
      cols: 80,
      rows: 24,
      geometryRevision: 1,
      bufferKind: 'normal',
      cursor: { x: 0, y: 0 },
      title: null,
      serializedScreen: `OLD_SCREEN_${index}`,
      downstreamReplayCursor: 5,
    },
    rawTail: `OLD_SCREEN_${index}`,
    rawTruncated: false,
    checksum: null,
    updatedAt: NOW,
  }
}

function terminalNode(index: number, sessionId: string | null) {
  return { id: `node-${index}`, kind: 'terminal', sessionId }
}

function committedState(nodes: ReturnType<typeof terminalNode>[]): NormalizedPersistedAppState {
  return { workspaces: [{ id: 'workspace-1', nodes, spaces: [] }] } as never
}

function createFixture() {
  const records = new Map<string, TerminalRecoveryRecord>([
    ['node-1', remoteRecord(1)],
    ['node-2', remoteRecord(2)],
  ])
  const store = (result: TerminalRecoveryMutationResult): TerminalRecoveryMutationResult => {
    if (result.ok) {
      records.set(result.record.nodeId, result.record)
    }
    return result
  }
  let reserveGate: Promise<void> | null = null
  repositoryFactory.mockResolvedValue({
    read: vi.fn(async (nodeId: string) => records.get(nodeId) ?? null),
    reserve: vi.fn(async input => {
      await reserveGate
      return store(
        reserveTerminalRecoveryRecord({ current: records.get(input.nodeId) ?? null, ...input }),
      )
    }),
    bind: vi.fn(async input =>
      store(bindTerminalRecoveryRecord({ current: records.get(input.nodeId) ?? null, ...input })),
    ),
    commit: vi.fn(async input =>
      store(commitTerminalRecoveryRecord({ current: records.get(input.nodeId) ?? null, ...input })),
    ),
    dispose: vi.fn(),
  })

  const active = new Set<string>()
  const snapshotFor = (sessionId: string) => ({
    sessionId,
    epoch: 1,
    appliedSeq: 8,
    presentationRevision: 2,
    cols: 80,
    rows: 24,
    geometryRevision: 1,
    bufferKind: 'normal' as const,
    cursor: { x: 0, y: 1 },
    title: null,
    serializedScreen: `AUTHORITATIVE_${sessionId}`,
  })
  const restoreRemoteSession = vi.fn(
    async (input: Parameters<MultiEndpointPtyRuntime['restoreRemoteSession']>[0]) => {
      const session = {
        sessionId: input.remoteSessionId,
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
      await input.beforeAttach?.(session, snapshotFor(input.homeSessionId), () => undefined)
      return session
    },
  )
  const ptyRuntime = {
    restoreRemoteSession,
    captureRecoveryPresentationSnapshot: vi.fn(async (_sessionId, captureSnapshot) => ({
      snapshot: await captureSnapshot(),
      downstreamReplayCursor: 8,
    })),
    resolveRecoveryRoute: vi.fn(async (sessionId: string, homeWorkerInstanceId: string) => ({
      kind: 'local' as const,
      workerInstanceId: homeWorkerInstanceId,
      sessionId,
    })),
  } as unknown as MultiEndpointPtyRuntime
  let owner: TerminalRecoveryOwner | null = null
  const flushRecovery = vi.fn(async () => ({ status: 'complete' as const, committed: 0 }))
  const hub = {
    registerSessionMetadata: vi.fn((input: { sessionId: string }) => active.add(input.sessionId)),
    restoreSessionPresentationBaseline: vi.fn(async () => undefined),
    recoveryPresentationSnapshotSession: vi.fn(async (sessionId: string) => snapshotFor(sessionId)),
    forgetSession: vi.fn((sessionId: string) => active.delete(sessionId)),
    isSessionActive: vi.fn((sessionId: string) => active.has(sessionId)),
    hasSession: vi.fn((sessionId: string) => active.has(sessionId)),
    listSessions: vi.fn(() => ({
      sessions: [...active].map(sessionId => ({ sessionId, status: 'running' })),
    })),
  }
  const ptyStreamService = {
    hub,
    instanceId: 'new-home-worker',
    freezeIngress: vi.fn(),
    drainPendingOperations: vi.fn(async () => undefined),
    flushRecovery,
    quiesce: vi.fn(async () => undefined),
    setRecoveryOwner: vi.fn((next: TerminalRecoveryOwner) => {
      owner = next
    }),
  } as unknown as PtyStreamService
  const runtime = createControlSurfaceTerminalRecoveryRuntime({
    enabled: true,
    userDataPath: '/tmp/opencove-recovery-restore-owners',
    getPersistenceStore: vi.fn(async () => ({}) as never),
    ptyRuntime,
    ptyStreamService,
  })
  const restore = async (index: number) =>
    await runtime.restoreTerminalSession({
      nodeId: `node-${index}`,
      sessionId: `home-session-${index}`,
      fallbackGeometry: { cols: 80, rows: 24 },
    })
  return {
    runtime,
    restore,
    active,
    flushRecovery,
    gateReserve: (gate: Promise<void>) => {
      reserveGate = gate
    },
    /** Spies on the real owner once the runtime has built it (after the first awaited call). */
    spyRetire: () => vi.spyOn(owner!, 'retireSession'),
  }
}

describe('terminal recovery ownership across a remote restore (#919)', () => {
  it('keeps the recovery bindings of other nodes while one remote terminal is restored', async () => {
    const fixture = createFixture()
    await expect(fixture.restore(1)).resolves.toBe(true)
    const retire = fixture.spyRetire()

    await expect(fixture.restore(2)).resolves.toBe(true)

    // Restoring node-2 must not retire node-1, whose session is still live and owned.
    expect(retire).not.toHaveBeenCalledWith('home-session-1')
    await fixture.runtime.dispose()
  })

  it('A2: a commit that predates the restore does not retire the restored binding', async () => {
    const fixture = createFixture()
    await expect(fixture.restore(1)).resolves.toBe(true)
    const retire = fixture.spyRetire()

    // The renderer's last save still shows the node without its live session.
    fixture.runtime.observeCommittedState(committedState([terminalNode(1, null)]))
    await fixture.runtime.settled()

    expect(retire).not.toHaveBeenCalledWith('home-session-1')
    await fixture.runtime.dispose()
  })

  it('T3: shutdown lands a scheduled reconciliation before its first flush', async () => {
    const fixture = createFixture()
    let release: () => void = () => undefined
    fixture.gateReserve(new Promise<void>(resolve => (release = resolve)))
    fixture.active.add('live-session')

    // A commit schedules a reconciliation whose reservation is still pending at shutdown.
    fixture.runtime.observeCommittedState(committedState([terminalNode(9, 'live-session')]))
    const drain = fixture.runtime.drainBeforeShutdown()
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(fixture.flushRecovery).not.toHaveBeenCalled()

    release()
    await drain
    expect(fixture.flushRecovery).toHaveBeenCalled()
    await fixture.runtime.dispose()
  })
})
