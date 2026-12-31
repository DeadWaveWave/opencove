import type { PresentationSnapshotTerminalResult } from '../../../../shared/contracts/dto'
import type { RemotePtyEndpointAttachedSessionState } from './remotePtyEndpointProxy.messageHandler'

type RemoteExit = { exitCode: number; seq: number }

type BufferedRemotePtyEvent =
  | { kind: 'data'; seq: number; data: string }
  | { kind: 'exit'; seq: number; exitCode: number }

type RemoteOverflowRecovery = {
  buffered: BufferedRemotePtyEvent[]
}

export interface RemotePtyOverflowRecoveryCoordinator {
  handleData: (remoteSessionId: string, data: string, seq: number) => void
  handleExit: (remoteSessionId: string, exitCode: number, seq: number) => void
  /** The remote Worker refused the attach: nothing more will come for this session. */
  handleSessionNotFound: (remoteSessionId: string) => void
  begin: (remoteSessionId: string) => void
  drainAndStopAccepting: () => Promise<void>
  forget: (remoteSessionId: string) => void
  dispose: () => void
}

/**
 * Orders what the remote Worker sends for a session, so that the session ends here only behind the
 * output the remote Worker still holds for it.
 */
export function createRemotePtyOverflowRecoveryCoordinator(options: {
  attachedSessions: Map<string, RemotePtyEndpointAttachedSessionState>
  fetchPresentationSnapshot: (
    remoteSessionId: string,
  ) => Promise<PresentationSnapshotTerminalResult>
  applyPresentationReset: (
    remoteSessionId: string,
    snapshot: PresentationSnapshotTerminalResult,
  ) => Promise<void>
  onPresentationResetSettled: (remoteSessionId: string, committed: boolean) => void
  emitData: (remoteSessionId: string, data: string) => void
  emitExit: (remoteSessionId: string, exitCode: number) => void
  reconnectFromLastAppliedCursor: () => void
}): RemotePtyOverflowRecoveryCoordinator {
  const recoveryBySessionId = new Map<string, RemoteOverflowRecovery>()
  const inFlightRecoveries = new Set<Promise<void>>()
  let disposed = false
  let stopping = false

  const publishData = (
    remoteSessionId: string,
    state: RemotePtyEndpointAttachedSessionState,
    data: string,
    seq: number,
  ): void => {
    // The remote Hub numbers its output without gaps; what it skips, it has already dropped.
    if (seq > state.lastSeq + 1) {
      state.outputIncomplete = true
    }
    state.lastSeq = seq
    options.emitData(remoteSessionId, data)
  }

  const publishExit = (
    remoteSessionId: string,
    state: RemotePtyEndpointAttachedSessionState,
    exit: RemoteExit,
  ): void => {
    if (exit.seq > state.lastSeq) {
      state.outputIncomplete = true
      state.lastSeq = exit.seq
    }
    options.emitExit(remoteSessionId, exit.exitCode)
  }

  /** Nothing follows this exit on the stream; it still waits for a snapshot under way. */
  const endSession = (
    remoteSessionId: string,
    state: RemotePtyEndpointAttachedSessionState,
    exit: RemoteExit,
  ): void => {
    const recovery = recoveryBySessionId.get(remoteSessionId)
    if (recovery) {
      recovery.buffered.push({ kind: 'exit', ...exit })
    } else if (!stopping) {
      publishExit(remoteSessionId, state, exit)
    }
  }

  const handleData = (remoteSessionId: string, data: string, seq: number): void => {
    const recovery = recoveryBySessionId.get(remoteSessionId)
    if (recovery) {
      recovery.buffered.push({ kind: 'data', seq, data })
      return
    }
    if (stopping) {
      return
    }
    const state = options.attachedSessions.get(remoteSessionId)
    if (!state || seq <= state.lastSeq) {
      return
    }
    publishData(remoteSessionId, state, data, seq)
  }

  const handleExit = (remoteSessionId: string, exitCode: number, seq: number): void => {
    const state = options.attachedSessions.get(remoteSessionId)
    if (!state) {
      return
    }
    state.announcedExit = { exitCode, seq }
    // The remote Hub sends an exit to every client, but output only to the ones that are attached.
    // Until it has answered our attach, the output is still to come: that answer replays it and
    // closes with this same exit.
    if (state.authorityEpoch !== null) {
      endSession(remoteSessionId, state, state.announcedExit)
    }
  }

  const handleSessionNotFound = (remoteSessionId: string): void => {
    const state = options.attachedSessions.get(remoteSessionId)
    if (state?.announcedExit) {
      endSession(remoteSessionId, state, state.announcedExit)
    }
  }

  const recover = async (
    remoteSessionId: string,
    recovery: RemoteOverflowRecovery,
  ): Promise<void> => {
    const snapshot = await options.fetchPresentationSnapshot(remoteSessionId)
    if (
      disposed ||
      recoveryBySessionId.get(remoteSessionId) !== recovery ||
      !options.attachedSessions.has(remoteSessionId)
    ) {
      return
    }
    await options.applyPresentationReset(remoteSessionId, snapshot)
    if (disposed || recoveryBySessionId.get(remoteSessionId) !== recovery) {
      options.onPresentationResetSettled(remoteSessionId, false)
      return
    }
    const state = options.attachedSessions.get(remoteSessionId)
    recoveryBySessionId.delete(remoteSessionId)
    if (!state) {
      return
    }

    // The cursor becomes public only after the replacement presentation has been applied.
    state.lastSeq = Math.max(state.lastSeq, snapshot.appliedSeq)
    options.onPresentationResetSettled(remoteSessionId, true)
    const buffered = [...recovery.buffered].sort((left, right) => left.seq - right.seq)
    for (const event of buffered) {
      if (event.kind === 'data' && event.seq <= state.lastSeq) {
        continue
      }
      // The connection changed after the snapshot was taken, and output fell in between. Attach
      // again behind the snapshot; a second gap at the same place is output that is gone.
      const reachable = event.kind === 'data' ? state.lastSeq + 1 : state.lastSeq
      if (event.seq > reachable && state.resyncedAtSeq !== state.lastSeq) {
        state.resyncedAtSeq = state.lastSeq
        options.reconnectFromLastAppliedCursor()
        return
      }
      if (event.kind === 'data') {
        publishData(remoteSessionId, state, event.data, event.seq)
        continue
      }
      publishExit(remoteSessionId, state, event)
      break
    }
  }

  const begin = (remoteSessionId: string): void => {
    if (
      disposed ||
      stopping ||
      recoveryBySessionId.has(remoteSessionId) ||
      !options.attachedSessions.has(remoteSessionId)
    ) {
      return
    }
    const recovery: RemoteOverflowRecovery = { buffered: [] }
    recoveryBySessionId.set(remoteSessionId, recovery)
    const lifecycle = recover(remoteSessionId, recovery)
      .catch(() => {
        if (recoveryBySessionId.get(remoteSessionId) === recovery) {
          recoveryBySessionId.delete(remoteSessionId)
        }
        // Buffered events are deliberately discarded. Reconnect from the unchanged public cursor,
        // then replay or re-enter this single-flight snapshot resync without committing a gap.
        if (!disposed && !stopping) {
          options.reconnectFromLastAppliedCursor()
        }
      })
      .finally(() => {
        inFlightRecoveries.delete(lifecycle)
      })
    inFlightRecoveries.add(lifecycle)
    void lifecycle
  }

  return {
    handleData,
    handleExit,
    handleSessionNotFound,
    begin,
    drainAndStopAccepting: async () => {
      stopping = true
      for (;;) {
        const observed = [...inFlightRecoveries]
        if (observed.length === 0) {
          return
        }
        // Recoveries may settle and remove themselves while this drain awaits the observed set.
        await Promise.allSettled(observed)
      }
    },
    forget: remoteSessionId => {
      recoveryBySessionId.delete(remoteSessionId)
    },
    dispose: () => {
      disposed = true
      stopping = true
      recoveryBySessionId.clear()
    },
  }
}
