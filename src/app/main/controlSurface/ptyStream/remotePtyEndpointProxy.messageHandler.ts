import { isAgentProviderId } from '../../../../shared/contracts/dto/agent'
import { normalizePiStateObservationMetadata } from '../../../../shared/runtime/piConversation'
import { normalizePiAgentSnapshot } from '../../../../shared/runtime/piAgentSnapshot'
import { isAgentHookStateSource } from '../../../../shared/runtime/agentHookStateSource'
import type {
  TerminalGeometryCommitResult,
  TerminalForegroundEvent,
  TerminalAgentReexecResult,
  TerminalSessionMetadataEvent,
  TerminalSessionStateEvent,
  TerminalWindowsPty,
} from '../../../../shared/contracts/dto'
import {
  parseTerminalForegroundEvent,
  parseTerminalGeometryCommitResult,
} from '../remote/remotePtyStreamMessageHandler'
import { normalizeWindowsPty } from '../../../../shared/terminal/windowsPtyMeta'
import { normalizeTerminalAgentActivitySnapshot } from '../../../../shared/runtime/terminalAgentActivity'
import { normalizeTerminalAgentReexecResult } from '../../../../shared/runtime/terminalAgentReexec'

export type RemotePtyEndpointAttachedSessionState = {
  lastSeq: number
  role: 'viewer' | 'controller'
  /** Null until the remote Worker has answered the attach of the current connection. */
  authorityEpoch: number | null
  /** How the session ended, from the moment the remote Worker said so until it has ended here. */
  announcedExit?: { exitCode: number; seq: number }
  /** Output is missing here that the remote Worker can no longer send. */
  outputIncomplete?: boolean
  /** Where an overflow recovery last found a gap behind its snapshot and attached again. */
  resyncedAtSeq?: number
}

export function createRemotePtyEndpointAttachedSessionState(): RemotePtyEndpointAttachedSessionState {
  return { lastSeq: 0, role: 'viewer', authorityEpoch: null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function normalizeOptionalFiniteInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null
  }
  return Math.floor(value)
}

function normalizeOptionalRawString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

export function createRemotePtyEndpointProxyMessageHandler(options: {
  attachedSessions: Map<string, RemotePtyEndpointAttachedSessionState>
  onHelloAck: (result: {
    agentReexecSupported: boolean
    geometryCommitAckSupported: boolean
    serverInstanceId: string | null
    /** `undefined`: the Worker did not say (an older one). */
    serverWindowsPty: TerminalWindowsPty | null | undefined
  }) => void
  onAgentReexecResult: (result: TerminalAgentReexecResult) => void
  onError: (input: { sessionId: string | null; code: string | null; message: string }) => void
  onResizeResult: (result: TerminalGeometryCommitResult) => void
  onData: (sessionId: string, data: string, seq: number) => void
  onExit: (sessionId: string, exitCode: number, seq: number) => void
  onForeground: (sessionId: string, event: TerminalForegroundEvent) => void
  onOverflow: (sessionId: string) => void
  onState: (sessionId: string, event: TerminalSessionStateEvent) => void
  onMetadata: (sessionId: string, metadata: TerminalSessionMetadataEvent) => void
}): (raw: string) => void {
  return raw => {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw) as unknown
    } catch {
      return
    }

    if (!isRecord(parsed) || typeof parsed.type !== 'string') {
      return
    }

    if (parsed.type === 'hello_ack') {
      const capabilities = isRecord(parsed.capabilities)
        ? (parsed.capabilities as Record<string, unknown>)
        : null
      options.onHelloAck({
        agentReexecSupported: capabilities?.agentReexec === 1,
        geometryCommitAckSupported: capabilities?.geometryCommitAck === 1,
        serverInstanceId: isRecord(parsed.server)
          ? normalizeOptionalRawString(parsed.server.instanceId)
          : null,
        serverWindowsPty: isRecord(parsed.server)
          ? normalizeWindowsPty(parsed.server.windowsPty)
          : undefined,
      })
      return
    }

    if (parsed.type === 'error') {
      options.onError({
        sessionId: normalizeOptionalRawString(parsed.sessionId),
        code: normalizeOptionalRawString(parsed.code),
        message: normalizeOptionalRawString(parsed.message) ?? 'PTY error',
      })
      return
    }

    const sessionId = normalizeOptionalRawString(parsed.sessionId)
    if (!sessionId) {
      return
    }

    if (parsed.type === 'attached') {
      // A session that has ended here in the meantime stays forgotten.
      const state = options.attachedSessions.get(sessionId)
      if (state) {
        state.role = parsed.role === 'controller' ? 'controller' : 'viewer'
        state.authorityEpoch = Math.max(0, normalizeOptionalFiniteInt(parsed.authorityEpoch) ?? 0)
      }
      return
    }

    if (parsed.type === 'control_changed') {
      const state = options.attachedSessions.get(sessionId)
      if (state) {
        state.role = parsed.role === 'controller' ? 'controller' : 'viewer'
        state.authorityEpoch = Math.max(0, normalizeOptionalFiniteInt(parsed.authorityEpoch) ?? 0)
      }
      return
    }

    if (parsed.type === 'resize_result') {
      const result = parseTerminalGeometryCommitResult(parsed)
      if (result) {
        options.onResizeResult(result)
      }
      return
    }

    if (parsed.type === 'agent_reexec_result') {
      const result = normalizeTerminalAgentReexecResult(parsed)
      if (result) {
        options.onAgentReexecResult(result)
      }
      return
    }

    if (parsed.type === 'data') {
      const data = normalizeOptionalRawString(parsed.data) ?? ''
      const seq = normalizeOptionalFiniteInt(parsed.seq) ?? 0
      if (data.length > 0) {
        options.onData(sessionId, data, seq)
      }
      return
    }

    if (parsed.type === 'exit') {
      const exitCode = normalizeOptionalFiniteInt(parsed.exitCode) ?? 0
      const seq = normalizeOptionalFiniteInt(parsed.seq) ?? 0
      options.onExit(sessionId, exitCode, seq)
      return
    }

    if (parsed.type === 'foreground') {
      const event = parseTerminalForegroundEvent(parsed)
      if (event) {
        options.onForeground(sessionId, event)
      }
      return
    }

    if (parsed.type === 'overflow') {
      options.onOverflow(sessionId)
      return
    }

    if (parsed.type === 'state') {
      const state =
        parsed.state === 'working' || parsed.state === 'waiting' || parsed.state === 'standby'
          ? parsed.state
          : null
      if (!state) {
        return
      }
      const source =
        parsed.source === 'launch' ||
        parsed.source === 'session_file' ||
        isAgentHookStateSource(parsed.source)
          ? parsed.source
          : null
      const hookInstallState =
        parsed.hookInstallState === 'installed' ||
        parsed.hookInstallState === 'partial' ||
        parsed.hookInstallState === 'not_installed' ||
        parsed.hookInstallState === 'error' ||
        parsed.hookInstallState === 'skipped' ||
        parsed.hookInstallState === 'not_required'
          ? parsed.hookInstallState
          : null
      const observedAtMs =
        typeof parsed.observedAtMs === 'number' &&
        Number.isFinite(parsed.observedAtMs) &&
        parsed.observedAtMs >= 0
          ? parsed.observedAtMs
          : null
      options.onState(sessionId, {
        sessionId,
        state,
        ...normalizePiStateObservationMetadata(parsed),
        ...(source ? { source } : {}),
        ...(hookInstallState ? { hookInstallState } : {}),
        ...(typeof parsed.degraded === 'boolean' ? { degraded: parsed.degraded } : {}),
        ...(observedAtMs !== null ? { observedAtMs } : {}),
      })
      return
    }

    if (parsed.type === 'metadata') {
      const resumeSessionId =
        typeof parsed.resumeSessionId === 'string' && parsed.resumeSessionId.trim().length > 0
          ? parsed.resumeSessionId.trim()
          : null
      const agentProvider = isAgentProviderId(parsed.agentProvider) ? parsed.agentProvider : null
      const profileId =
        typeof parsed.profileId === 'string' && parsed.profileId.trim().length > 0
          ? parsed.profileId.trim()
          : null
      const runtimeKind =
        parsed.runtimeKind === 'windows' ||
        parsed.runtimeKind === 'wsl' ||
        parsed.runtimeKind === 'posix'
          ? parsed.runtimeKind
          : null
      const piSnapshot = normalizePiAgentSnapshot(parsed.piSnapshot)
      if (parsed.piSnapshot !== undefined && (!piSnapshot || agentProvider !== 'pi')) {
        return
      }
      const terminalAgentActivity = normalizeTerminalAgentActivitySnapshot(
        parsed.terminalAgentActivity,
      )
      options.onMetadata(sessionId, {
        sessionId,
        resumeSessionId,
        ...(agentProvider ? { agentProvider } : {}),
        ...(profileId ? { profileId } : {}),
        ...(runtimeKind ? { runtimeKind } : {}),
        ...(terminalAgentActivity ? { terminalAgentActivity } : {}),
        ...(piSnapshot ? { piSnapshot } : {}),
      })
    }
  }
}
