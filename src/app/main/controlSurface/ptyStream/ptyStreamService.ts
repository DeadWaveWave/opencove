import { subscribeAgentRuntimeSocket } from './agentRuntimeSocket'
import type { AgentRunStateRuntime } from '../../../../contexts/agent/application/AgentRunStateRuntime'
import type { SessionGrantRegistry } from '../http/sessionGrantRegistry'
import type { IncomingMessage } from 'node:http'
import { randomBytes } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import type { Duplex } from 'node:stream'
import type { WebSessionManager } from '../http/webSessionManager'
import type { ControlSurfacePtyRuntime } from '../handlers/sessionPtyRuntime'
import { PtyStreamHub } from './ptyStreamHub'
import { resolveRuntimeWindowsPty } from '../../../../platform/terminal/presentation/runtimeWindowsPty'
import { sendPtyError } from './ptyStreamWire'
import type {
  TerminalRecoveryFlushResult,
  TerminalRecoveryOwner,
} from '../../../../contexts/terminal/application/recovery/TerminalRecoveryOwner'
import {
  isPtyStreamRecord as isRecord,
  normalizePtyStreamAfterSeq as normalizeAfterSeq,
  normalizePtyStreamGeometryReason as normalizeGeometryReason,
  normalizePtyStreamOptionalNonNegativeInt as normalizeOptionalNonNegativeInt,
  normalizePtyStreamOptionalPositiveInt as normalizeOptionalPositiveInt,
  normalizePtyStreamOptionalString as normalizeOptionalString,
  normalizePtyStreamPositiveInt as normalizePositiveInt,
  normalizePtyStreamRole as normalizeRole,
  normalizePtyStreamWriteData as normalizePtyWriteData,
  normalizePtyStreamWriteEncoding as normalizePtyWriteEncoding,
} from './ptyStreamMessageValidation'
import { createPtyStreamPresentationResetBarrier } from './ptyStreamService.presentationResetBarrier'
import { normalizeTerminalAgentReexecInput } from '../../../../shared/runtime/terminalAgentReexec'
import type { ControlSurfacePtyClientCloseFilter } from '../controlSurfaceHttpRuntime.contract'
import {
  closePtyStreamClients,
  handlePtyStreamUpgrade,
  type PtyStreamClientState,
  type PtyStreamUpgradeContext,
} from './ptyStreamService.clientAccess'

export const PTY_STREAM_PROTOCOL_VERSION = 1 as const
export const PTY_STREAM_WS_PATH = '/pty'
export const PTY_STREAM_WS_SUBPROTOCOL = 'opencove-pty.v1'

function normalizeSessionId(value: unknown): string | null {
  const sessionId = normalizeOptionalString(value)
  return sessionId
}

export interface PtyStreamService {
  hub: PtyStreamHub
  instanceId: string
  setRecoveryOwner: (owner: TerminalRecoveryOwner | null) => void
  flushRecovery: () => Promise<TerminalRecoveryFlushResult>
  drainPendingOperations: () => Promise<void>
  /** Stops new client commands while runtime output continues feeding the durability owner. */
  freezeIngress: () => void
  /** Establishes the runtime-output cutoff after the pre-cutoff durability drain completes. */
  quiesce: () => Promise<void>
  handleUpgrade: (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    context?: PtyStreamUpgradeContext,
  ) => void
  closeClients: (filter: ControlSurfacePtyClientCloseFilter) => number
  dispose: () => void
}

export function createPtyStreamService(options: {
  token: string
  agentRuns?: AgentRunStateRuntime
  sessionGrants?: SessionGrantRegistry
  webSessions: WebSessionManager
  now: () => Date
  ptyRuntime: ControlSurfacePtyRuntime
  replayWindowMaxBytes: number
  allowQueryToken?: boolean
  onGeometryCommitted?: (event: { sessionId: string; cols: number; rows: number }) => void
}): PtyStreamService {
  const allowQueryToken = options.allowQueryToken === true
  let recoveryOwner: TerminalRecoveryOwner | null = null
  let runtimeEventsQuiesced = false
  let quiescePromise: Promise<void> | null = null
  const hub = new PtyStreamHub({
    ptyRuntime: options.ptyRuntime,
    agentRuns: options.agentRuns,
    replayWindowMaxBytes: options.replayWindowMaxBytes,
    onGeometryCommitted: options.onGeometryCommitted,
    onPresentationMutation: sessionId => {
      recoveryOwner?.notePresentationMutation({ sessionId })
    },
  })
  const presentationResetBarrier = createPtyStreamPresentationResetBarrier({
    expectsCommit: typeof options.ptyRuntime.onPresentationResetCommitted === 'function',
    applyReset: async ({ sessionId, snapshot }) =>
      await hub.replaceSessionPresentationCurrent({ sessionId, snapshot }),
    onCommitted: sessionId => recoveryOwner?.notePresentationMutation({ sessionId }),
  })

  const disposeDataListener = options.ptyRuntime.onData(({ sessionId, data }) => {
    hub.handlePtyData(sessionId, data)
    recoveryOwner?.noteOutput({ sessionId, data })
  })

  const disposeExitListener = options.ptyRuntime.onExit(event => {
    const { sessionId } = event
    hub.handlePtyExit(sessionId, event.exitCode, { outputIncomplete: event.outputIncomplete })
    const owner = recoveryOwner
    if (owner) {
      void owner
        .retireSession(sessionId)
        .then(result => {
          if (result.status === 'degraded') {
            process.stderr.write(
              `[opencove] terminal recovery exit retire degraded for ${sessionId}: ${JSON.stringify(result.failures)}\n`,
            )
          }
        })
        .catch(error => {
          const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error)
          process.stderr.write(
            `[opencove] terminal recovery exit retire failed for ${sessionId}: ${detail}\n`,
          )
        })
    }
  })

  const disposeForegroundListener = options.ptyRuntime.onForeground?.(event => {
    hub.registerSessionForeground(event)
  })

  const disposeTranscripts = options.ptyRuntime.onClaudeTranscript?.(record =>
    hub.registerClaudeTranscript(record),
  )
  const disposeStateListener = options.ptyRuntime.onState?.(event => {
    hub.registerSessionAgentState(event)
  })

  const disposeMetadataListener = options.ptyRuntime.onMetadata?.(metadata => {
    hub.registerSessionAgentMetadata(metadata)
  })
  const disposePresentationResetListener = options.ptyRuntime.onPresentationReset?.(event =>
    presentationResetBarrier.apply(event),
  )
  const disposePresentationResetCommittedListener =
    options.ptyRuntime.onPresentationResetCommitted?.(event =>
      presentationResetBarrier.settle(event),
    )
  let ingressFrozen = false
  const freezeIngress = (): void => {
    if (ingressFrozen) {
      return
    }
    ingressFrozen = true
    clients.forEach(client => {
      try {
        client.close()
      } catch {
        // ignore
      }
    })
  }
  const quiesce = async (): Promise<void> => {
    if (runtimeEventsQuiesced) {
      return
    }
    if (!quiescePromise) {
      quiescePromise = (async () => {
        // Runtime-owned overflow recovery starts before the reset reaches this service. Freeze its
        // transport and drain fetch/apply/buffer settlement before closing the local reset barrier.
        await options.ptyRuntime.drainPresentationRecovery?.()
        await presentationResetBarrier.drainAndStopAccepting()
        await hub.drainRecoveryOperations()
        disposeDataListener()
        disposeExitListener()
        disposeForegroundListener?.()
        disposeTranscripts?.()
        disposeStateListener?.()
        disposeMetadataListener?.()
        disposePresentationResetListener?.()
        disposePresentationResetCommittedListener?.()
        hub.agentRuns.dispose()
        runtimeEventsQuiesced = true
      })()
    }
    await quiescePromise
  }

  const instanceId = randomBytes(18).toString('base64url')
  const clients = new Set<WebSocket>()
  const stateBySocket = new WeakMap<WebSocket, PtyStreamClientState>()

  const wss = new WebSocketServer({
    noServer: true,
    clientTracking: false,
    perMessageDeflate: false,
    handleProtocols: protocols => {
      return protocols.has(PTY_STREAM_WS_SUBPROTOCOL) ? PTY_STREAM_WS_SUBPROTOCOL : false
    },
  })

  const closeWithError = (ws: WebSocket, code: string, message: string): void => {
    try {
      ws.send(JSON.stringify({ type: 'error', code, message }))
    } catch {
      // ignore
    }

    try {
      ws.close()
    } catch {
      // ignore
    }
  }

  wss.on('connection', ws => {
    const state = stateBySocket.get(ws)
    if (!state) {
      ws.close()
      return
    }

    clients.add(ws)

    ws.once('close', () => {
      clients.delete(ws)
      hub.unregisterClient(state.clientId)
    })

    const handshakeTimer = setTimeout(() => {
      closeWithError(ws, 'protocol.missing_hello', 'Missing hello message.')
    }, 2_000)

    ws.on('message', raw => {
      if (ingressFrozen) {
        return
      }
      if (
        state.auth.kind === 'session-grant' &&
        !options.sessionGrants?.isActive(state.auth.grant.grantId)
      ) {
        ws.terminate()
        return
      }
      const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : ''
      if (text.trim().length === 0) {
        return
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(text) as unknown
      } catch {
        closeWithError(ws, 'protocol.invalid_json', 'Invalid JSON message.')
        return
      }

      if (!isRecord(parsed)) {
        closeWithError(ws, 'protocol.invalid_message', 'Invalid message.')
        return
      }

      const message = parsed
      const type = message.type

      if (!state.didHandshake) {
        if (type !== 'hello') {
          closeWithError(ws, 'protocol.expected_hello', 'Expected hello message.')
          return
        }

        const protocolVersion = message.protocolVersion
        if (protocolVersion !== PTY_STREAM_PROTOCOL_VERSION) {
          closeWithError(ws, 'protocol.version_mismatch', 'Unsupported protocol version.')
          return
        }

        const client = message.client
        const clientKind =
          client && typeof client === 'object' && !Array.isArray(client)
            ? (client as Record<string, unknown>).kind
            : null

        state.kind =
          clientKind === 'web' || clientKind === 'desktop' || clientKind === 'cli'
            ? clientKind
            : 'unknown'
        state.didHandshake = true
        clearTimeout(handshakeTimer)

        hub.registerClient({
          clientId: state.clientId,
          kind: state.kind,
          ws,
        })

        try {
          ws.send(
            JSON.stringify({
              type: 'hello_ack',
              protocolVersion: PTY_STREAM_PROTOCOL_VERSION,
              server: {
                instanceId,
                // The ConPTY of this machine, for a hub that mirrors the sessions it hosts here.
                windowsPty: resolveRuntimeWindowsPty(),
              },
              capabilities: {
                roles: ['viewer', 'controller'],
                replayWindow: { maxBytes: options.replayWindowMaxBytes },
                geometryCommitAck: 1,
                agentReexec: 1,
                agentRunEvents: 1,
                authorityEpoch: 1,
              },
            }),
          )
        } catch {
          // ignore
        }

        if (message.agentRunEvents === 1) {
          subscribeAgentRuntimeSocket(hub.agentRuns.registry, ws, message.agentRunCursor)
        }
        return
      }

      if (typeof type !== 'string') {
        closeWithError(ws, 'protocol.invalid_message', 'Invalid message.')
        return
      }

      if (state.auth.kind === 'session-grant' && type !== 'attach' && type !== 'detach') {
        closeWithError(ws, 'common.forbidden', 'Session grants permit viewer attachment only.')
        return
      }
      if (type === 'attach') {
        const sessionId = normalizeSessionId(message.sessionId)
        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        hub.attach({
          clientId: state.clientId,
          sessionId,
          afterSeq: normalizeAfterSeq(message.afterSeq),
          role: state.auth.kind === 'session-grant' ? 'viewer' : normalizeRole(message.role),
        })
        return
      }

      if (type === 'detach') {
        const sessionId = normalizeSessionId(message.sessionId)
        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        hub.detach(state.clientId, sessionId)
        return
      }

      if (type === 'request_control') {
        const sessionId = normalizeSessionId(message.sessionId)
        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        hub.requestControl({ clientId: state.clientId, sessionId })
        return
      }

      if (type === 'release_control') {
        const sessionId = normalizeSessionId(message.sessionId)
        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        hub.releaseControl({ clientId: state.clientId, sessionId })
        return
      }

      if (type === 'write') {
        const sessionId = normalizeSessionId(message.sessionId)
        const data = normalizePtyWriteData(message.data)
        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        const encoding = normalizePtyWriteEncoding(message.encoding)
        if (encoding === null) {
          // Not text: bytes above 0x7f would be corrupted. Not a close: the socket carries every
          // terminal of this client, and a newer client may send an encoding this Worker lacks.
          sendPtyError(
            ws,
            sessionId,
            'session.invalid_write_encoding',
            'Unsupported write encoding; the write was dropped.',
          )
          return
        }

        hub.write({ clientId: state.clientId, sessionId, data, ...encoding })
        return
      }

      if (type === 'agent_reexec') {
        const input = normalizeTerminalAgentReexecInput(message)
        if (!input?.operationId) {
          closeWithError(ws, 'protocol.invalid_message', 'Invalid terminal Agent re-exec.')
          return
        }
        void hub.reexecAgent({ ...input, clientId: state.clientId })
        return
      }

      if (type === 'resize') {
        const sessionId = normalizeSessionId(message.sessionId)
        const cols = normalizePositiveInt(message.cols)
        const rows = normalizePositiveInt(message.rows)
        const reason = normalizeGeometryReason(message.reason)
        const revision = normalizeOptionalPositiveInt(message.revision)
        const operationId = normalizeOptionalString(message.operationId)
        const baseGeometryRevision =
          message.baseGeometryRevision === null
            ? null
            : normalizeOptionalPositiveInt(message.baseGeometryRevision)
        const authorityEpoch =
          message.authorityEpoch === null
            ? null
            : normalizeOptionalNonNegativeInt(message.authorityEpoch)

        if (!sessionId) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing sessionId.')
          return
        }

        if (!cols || !rows) {
          closeWithError(ws, 'protocol.invalid_message', 'Missing cols/rows.')
          return
        }

        void hub.resize({
          clientId: state.clientId,
          sessionId,
          cols,
          rows,
          reason,
          ...(operationId ? { operationId } : {}),
          ...(message.baseGeometryRevision === null || baseGeometryRevision !== null
            ? { baseGeometryRevision }
            : {}),
          ...(message.authorityEpoch === null || authorityEpoch !== null ? { authorityEpoch } : {}),
          ...(revision !== null ? { revision } : {}),
        })
        return
      }

      closeWithError(ws, 'protocol.unknown_message', `Unsupported message type: ${type}`)
    })
  })

  const handleUpgrade = (
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    context: PtyStreamUpgradeContext = { listenerRole: 'combined' },
  ): void => {
    handlePtyStreamUpgrade({
      req,
      socket,
      head,
      context,
      ingressFrozen,
      token: options.token,
      sessionGrants: options.sessionGrants,
      webSessions: options.webSessions,
      allowQueryToken,
      now: options.now,
      path: PTY_STREAM_WS_PATH,
      subprotocol: PTY_STREAM_WS_SUBPROTOCOL,
      wss,
      stateBySocket,
    })
  }

  return {
    hub,
    instanceId,
    setRecoveryOwner: owner => {
      recoveryOwner = owner
    },
    flushRecovery: async () =>
      recoveryOwner?.flushAll() ?? { status: 'complete', committed: 0, failures: [] },
    drainPendingOperations: async () => await hub.drainRecoveryOperations(),
    freezeIngress,
    quiesce,
    handleUpgrade,
    closeClients: filter => closePtyStreamClients({ clients, stateBySocket, filter }),
    dispose: () => {
      freezeIngress()
      clients.clear()

      try {
        wss.close()
      } catch {
        // ignore
      }

      void quiesce()
    },
  }
}
