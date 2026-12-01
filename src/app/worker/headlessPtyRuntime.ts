import type { SessionRuntimeWrite } from '../../shared/runtime/sessionInputProvenance'
import {
  getPromptSubmissionEvidence,
  setPromptSubmissionEvidence,
} from '../../shared/runtime/agentHook/claudePromptEvidence'
import { physicalSpawnLifecycle } from '../../shared/runtime/physicalSpawnLifecycle'
import {
  ClaudeTranscriptChannel,
  type ClaudeTranscriptPort,
} from '../../shared/runtime/agentHook/claudeTranscript'
import { randomUUID } from 'node:crypto'
import type { AgentSessionDiscovery } from '../../contexts/agent/application/ports/AgentSessionDiscovery'
import type {
  AgentProviderId,
  AgentHookInstallState,
  AgentHookCoverage,
  ResizeTerminalInput,
  TerminalForegroundEvent,
  TerminalGeometryCommitResult,
  TerminalSessionMetadataEvent,
  TerminalSessionStateEvent,
} from '../../shared/contracts/dto'
import {
  createSessionStateWatcherController,
  type SessionStateWatcherStartInput,
} from '../../contexts/terminal/presentation/main-ipc/sessionStateWatcher'
import { isDebugCrashHostEnabled } from '../../contexts/terminal/presentation/main-ipc/debugCrashHost'
import { TerminalProfileResolver } from '../../platform/terminal/TerminalProfileResolver'
import type { ListTerminalProfilesResult } from '../../shared/contracts/dto'
import { stripAutomaticTerminalQueriesFromOutput } from '../../shared/terminal/automaticTerminalSequences'
import type { TerminalProcessEnginePort } from '../../contexts/terminal/application/ports/TerminalProcessEnginePort'
import {
  SessionRegistrationOwner,
  SessionRegistrationRejectedError,
} from '../../shared/runtime/sessionRegistrationOwner'

type SpawnSessionOptions = {
  cwd: string
  cols: number
  rows: number
  command: string
  args: string[]
  env?: NodeJS.ProcessEnv
  agentProvider?: AgentProviderId
  initialAgentState?: 'working' | 'standby'
  hookCoverage?: AgentHookCoverage
  hookInstallState?: AgentHookInstallState
}

export interface HeadlessPtyRuntime extends ClaudeTranscriptPort {
  isIdle: () => boolean
  listProfiles: () => Promise<ListTerminalProfilesResult>
  spawnSession: (options: SpawnSessionOptions) => Promise<{ sessionId: string }>
  write: SessionRuntimeWrite
  probeForeground: (sessionId: string) => void
  resize: (input: ResizeTerminalInput) => Promise<TerminalGeometryCommitResult>
  kill: (sessionId: string) => void
  onData: (listener: (event: { sessionId: string; data: string }) => void) => () => void
  onExit: (listener: (event: { sessionId: string; exitCode: number }) => void) => () => void
  onForeground: (listener: (event: TerminalForegroundEvent) => void) => () => void
  onState: (listener: (event: TerminalSessionStateEvent) => void) => () => void
  onMetadata: (listener: (event: TerminalSessionMetadataEvent) => void) => () => void
  startSessionStateWatcher: (input: SessionStateWatcherStartInput) => void
  disposeSessionStateWatcher: (sessionId: string) => void
  debugCrashHost?: () => void | Promise<void>
  dispose: () => void | Promise<void>
}

export function createHeadlessPtyRuntime(options: {
  processEngine: TerminalProcessEnginePort
  sessionDiscovery?: AgentSessionDiscovery
}): HeadlessPtyRuntime {
  const { processEngine } = options
  const debugCrashHostEnabled = isDebugCrashHostEnabled()
  const dataListeners = new Set<(event: { sessionId: string; data: string }) => void>()
  const exitListeners = new Set<(event: { sessionId: string; exitCode: number }) => void>()
  const foregroundListeners = new Set<(event: TerminalForegroundEvent) => void>()
  const transcripts = new ClaudeTranscriptChannel()
  const stateListeners = new Set<(event: TerminalSessionStateEvent) => void>()
  const metadataListeners = new Set<(event: TerminalSessionMetadataEvent) => void>()
  const profileResolver = new TerminalProfileResolver()
  const hookInstallStateBySessionId = new Map<
    string,
    TerminalSessionStateEvent['hookInstallState']
  >()
  const providerBySessionId = new Map<string, AgentProviderId>()
  const sessionRegistrations = new SessionRegistrationOwner()

  const emitState = (event: TerminalSessionStateEvent): void => {
    stateListeners.forEach(listener => listener(event))
  }

  const sessionStateWatcher = createSessionStateWatcherController({
    sessionDiscovery: options.sessionDiscovery,
    sendToAllWindows: () => undefined,
    reportIssue: message => {
      process.stderr.write(`${message}\n`)
    },
    onClaudeTranscript: transcripts.emit,
    onState: event => {
      const enriched = {
        ...event,
        source: event.source ?? 'session_file',
        ...(hookInstallStateBySessionId.get(event.sessionId)
          ? { hookInstallState: hookInstallStateBySessionId.get(event.sessionId) }
          : {}),
      }
      const evidence = getPromptSubmissionEvidence(event)
      if (evidence) {
        setPromptSubmissionEvidence(enriched, evidence)
      }
      emitState(enriched)
    },
    onMetadata: event => {
      metadataListeners.forEach(listener => listener(event))
    },
  })

  const disposeDataListener = processEngine.onData(event => {
    const { visibleData, replies } = stripAutomaticTerminalQueriesFromOutput(event.data)
    replies.forEach(reply => {
      processEngine.write(event.sessionId, reply)
    })

    if (visibleData.length === 0) {
      return
    }

    dataListeners.forEach(listener => listener({ ...event, data: visibleData }))
  })

  const disposeExitListener = processEngine.onExit(event => {
    sessionRegistrations.noteCompletion(event.sessionId)
    exitListeners.forEach(listener => listener(event))
    if (providerBySessionId.get(event.sessionId) === 'codex') {
      emitState({
        sessionId: event.sessionId,
        state: 'standby',
        source: 'codex_hook',
        hookInstallState: hookInstallStateBySessionId.get(event.sessionId),
      })
    }
    sessionStateWatcher.disposeSession(event.sessionId, true)
    providerBySessionId.delete(event.sessionId)
    hookInstallStateBySessionId.delete(event.sessionId)
  })
  const disposeForegroundListener = processEngine.onForeground(event => {
    foregroundListeners.forEach(listener => listener(event))
    if (!event.shellOnly) {
      return
    }
    if (providerBySessionId.get(event.sessionId) !== 'codex') {
      return
    }
    emitState({
      sessionId: event.sessionId,
      state: 'standby',
      source: 'codex_hook',
      hookInstallState: hookInstallStateBySessionId.get(event.sessionId),
    })
  })

  let isDisposed = false

  return {
    isIdle: () => sessionRegistrations.isIdle(),
    listProfiles: async () => await profileResolver.listProfiles(),
    spawnSession: async input => {
      const registration = sessionRegistrations.begin()
      let spawned: { sessionId: string }
      try {
        physicalSpawnLifecycle.getStore()?.beforeDispatch(input)
        spawned = await processEngine.spawn({
          ...input,
          sessionKind: input.agentProvider ? 'agent' : 'shell',
        })
      } catch (error) {
        registration.cancel()
        throw error
      }

      const disposition = registration.complete(spawned.sessionId)
      physicalSpawnLifecycle.getStore()?.started(spawned.sessionId)
      if (disposition === 'completed') {
        physicalSpawnLifecycle.getStore()?.completed(spawned.sessionId)
      }
      if (disposition !== 'active') {
        const registrationError = new SessionRegistrationRejectedError(
          spawned.sessionId,
          disposition,
        )
        if (disposition === 'owner_disposed') {
          let cleanupError: unknown = null
          try {
            processEngine.kill(spawned.sessionId)
          } catch (error) {
            cleanupError = error
          }
          if (cleanupError) {
            throw new AggregateError(
              [registrationError, cleanupError],
              '[pty] failed to retire a session returned after headless runtime disposal',
            )
          }
        }
        throw registrationError
      }

      if (input.agentProvider) {
        metadataListeners.forEach(listener =>
          listener({
            sessionId: spawned.sessionId,
            resumeSessionId: null,
            agentProvider: input.agentProvider,
            agentLaunchKind: 'managed',
            hookCoverage: input.hookCoverage,
            hookInstallState: input.hookInstallState,
          }),
        )
      }
      if (input.agentProvider && input.hookInstallState) {
        providerBySessionId.set(spawned.sessionId, input.agentProvider)
        hookInstallStateBySessionId.set(spawned.sessionId, input.hookInstallState)
        emitState({
          sessionId: spawned.sessionId,
          state: input.initialAgentState ?? 'working',
          source: 'launch',
          hookInstallState: input.hookInstallState,
        })
      }
      return spawned
    },
    write: (sessionId, data, encoding, provenance) => {
try { (process as any).getBuiltinModule('node:fs').appendFileSync((process as any).getBuiltinModule('node:path').join((process as any).getBuiltinModule('node:os').tmpdir(), 'probe795-hops.log'), `headless-write pid=${process.pid} enc=${String(encoding)} head=${Buffer.from(String(data).slice(0, 8), 'latin1').toString('hex')}\n`) } catch { /* probe */ }
      if (encoding === undefined) {
        processEngine.write(sessionId, data)
      } else {
        processEngine.write(sessionId, data, encoding)
      }
      if (provenance) {
        sessionStateWatcher.noteInteraction(sessionId, data, provenance)
      } else {
        sessionStateWatcher.noteInteraction(sessionId, data)
      }
    },
    probeForeground: sessionId => {
      processEngine.probeForeground(sessionId)
    },
    resize: async input => {
      const operationId = input.operationId?.trim() || randomUUID()
      try {
        const appliedGeometry = await processEngine.resize(input.sessionId, input.cols, input.rows)
        if (appliedGeometry.status === 'applied_unverified') {
          return {
            sessionId: input.sessionId,
            operationId,
            status: 'accepted_unverified',
            changed: false,
            geometry: null,
            authority: null,
          }
        }
        return {
          sessionId: input.sessionId,
          operationId,
          status: 'accepted',
          changed: true,
          geometry: {
            cols: appliedGeometry.cols,
            rows: appliedGeometry.rows,
            revision: null,
          },
          authority: null,
        }
      } catch {
        return {
          sessionId: input.sessionId,
          operationId,
          status: 'runtime_failed',
          changed: false,
          geometry: null,
          authority: null,
        }
      }
    },
    kill: sessionId => {
      sessionStateWatcher.disposeSession(sessionId, true)
      providerBySessionId.delete(sessionId)
      hookInstallStateBySessionId.delete(sessionId)
      processEngine.kill(sessionId)
    },
    onData: listener => {
      dataListeners.add(listener)
      return () => {
        dataListeners.delete(listener)
      }
    },
    onExit: listener => {
      exitListeners.add(listener)
      return () => {
        exitListeners.delete(listener)
      }
    },
    onForeground: listener => {
      foregroundListeners.add(listener)
      return () => {
        foregroundListeners.delete(listener)
      }
    },
    onClaudeTranscript: transcripts.subscribe,
    onState: listener => {
      stateListeners.add(listener)
      return () => {
        stateListeners.delete(listener)
      }
    },
    onMetadata: listener => {
      metadataListeners.add(listener)
      return () => {
        metadataListeners.delete(listener)
      }
    },
    startSessionStateWatcher: input => {
      sessionStateWatcher.start(input)
    },
    disposeSessionStateWatcher: sessionId => {
      sessionStateWatcher.disposeSession(sessionId)
    },
    ...(debugCrashHostEnabled
      ? {
          debugCrashHost: async () => {
            await processEngine.crashForDebug?.()
          },
        }
      : {}),
    dispose: () => {
      if (isDisposed) {
        return
      }
      isDisposed = true

      disposeDataListener()
      disposeExitListener()
      disposeForegroundListener()
      dataListeners.clear()
      exitListeners.clear()
      foregroundListeners.clear()
      transcripts.dispose()
      stateListeners.clear()
      metadataListeners.clear()
      hookInstallStateBySessionId.clear()
      providerBySessionId.clear()
      sessionRegistrations.dispose()
      sessionStateWatcher.dispose()
      return processEngine.dispose()
    },
  }
}
