import { resolveManagedClaudeLaunchMirrors } from '../../../shared/contracts/managedClaudeLaunchMirrors'
import type {
  ManagedClaudeLifecycleReceipt,
  ManagedClaudeBindingObservation,
} from '../../../shared/contracts/managedClaudeLaunch'
import { ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../../shared/contracts/ipc'
import type {
  AgentProviderId,
  LaunchAgentInput,
  LaunchAgentResult,
  ListAgentSessionsInput,
  ListAgentSessionsResult,
  ListAgentModelsInput,
  ListAgentModelsResult,
  ListInstalledAgentProvidersResult,
  ReadAgentLastMessageInput,
  ReadAgentLastMessageResult,
  ResolveAgentResumeSessionInput,
  ResolveAgentResumeSessionResult,
} from '../../../shared/contracts/dto'
import { createAppError } from '../../../shared/errors/appError'
import type { IpcRegistrationDisposable } from './types'
import { registerHandledIpc } from '../../../platform/ipc/registerHandledIpc'
import type {
  ControlSurfaceRemoteEndpoint,
  ControlSurfaceRemoteEndpointResolver,
} from '../controlSurface/remote/controlSurfaceHttpClient'
import { invokeControlSurface } from '../controlSurface/remote/controlSurfaceHttpClient'
import type { PtyRuntime } from '../../../contexts/terminal/presentation/main-ipc/runtime'
import { isRemotePtyRuntime } from '../controlSurface/remote/remotePtyRuntime.type'
import { SELECTABLE_AGENT_PROVIDERS } from '../../../contexts/settings/domain/agentSettings.providers'
import {
  describeAgentLaunchError,
  logAgentLaunchError,
  logAgentLaunchInfo,
} from '../../../shared/diagnostics/agentLaunchRuntimeDiagnostics'

function normalizeRequiredString(value: unknown, debugName: string): string {
  if (typeof value !== 'string') {
    throw createAppError('common.invalid_input', { debugMessage: `Invalid ${debugName}` })
  }

  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw createAppError('common.invalid_input', { debugMessage: `Missing ${debugName}` })
  }

  return trimmed
}

function normalizeStartedAtMs(value: string): number {
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) {
    throw createAppError('common.invalid_input', { debugMessage: 'Invalid startedAt timestamp' })
  }

  return timestamp
}

async function resolveWorkerEndpoint(
  resolver: ControlSurfaceRemoteEndpointResolver,
): Promise<ControlSurfaceRemoteEndpoint> {
  const endpoint = await resolver()
  if (!endpoint) {
    throw createAppError('worker.unavailable')
  }

  return endpoint
}

async function invokeOk<TValue>(
  endpoint: ControlSurfaceRemoteEndpoint,
  request: import('../../../shared/contracts/controlSurface').ControlSurfaceInvokeRequest,
): Promise<TValue> {
  const { httpStatus, result } = await invokeControlSurface(endpoint, request)
  if (httpStatus !== 200 || !result) {
    throw createAppError('common.unexpected', {
      debugMessage: `Worker invoke failed (HTTP ${httpStatus}).`,
    })
  }

  if (result.ok !== true) {
    throw createAppError(result.error)
  }

  return result.value as TValue
}

type AgentSessionLookup = {
  sessionId: string
  startedAtMs: number
}

async function resolveAgentSessionIdForLookup(options: {
  endpoint: ControlSurfaceRemoteEndpoint
  provider: AgentProviderId
  cwd: string
  startedAt: string
}): Promise<AgentSessionLookup | null> {
  const desiredStartedAtMs = normalizeStartedAtMs(options.startedAt)

  const list = await invokeOk<{
    sessions: Array<{ sessionId: string; kind: string; cwd: string; startedAt: string }>
  }>(options.endpoint, { kind: 'query', id: 'session.list', payload: null })

  const candidates = list.sessions
    .filter(session => session.kind === 'agent' && session.cwd.trim() === options.cwd.trim())
    .map(session => ({
      sessionId: session.sessionId,
      startedAtMs: Date.parse(session.startedAt),
    }))
    .filter(candidate => Number.isFinite(candidate.startedAtMs))

  if (candidates.length === 0) {
    return null
  }

  const scored = await Promise.all(
    candidates.map(async candidate => {
      try {
        const info = await invokeOk<{ provider: AgentProviderId; startedAt: string }>(
          options.endpoint,
          { kind: 'query', id: 'session.get', payload: { sessionId: candidate.sessionId } },
        )
        if (info.provider !== options.provider) {
          return null
        }

        const startedAtMs = Date.parse(info.startedAt)
        const delta = Math.abs(startedAtMs - desiredStartedAtMs)
        return { sessionId: candidate.sessionId, startedAtMs, delta }
      } catch {
        return null
      }
    }),
  )

  const matches = scored.filter(
    (candidate): candidate is { sessionId: string; startedAtMs: number; delta: number } =>
      candidate !== null,
  )

  if (matches.length === 0) {
    return null
  }

  matches.sort((a, b) => a.delta - b.delta)
  const best = matches[0]
  if (!best) {
    return null
  }

  // Be tolerant of renderer-side timestamps (they do not round-trip startedAt from the worker).
  if (best.delta > 10 * 60 * 1000) {
    return null
  }

  return { sessionId: best.sessionId, startedAtMs: best.startedAtMs }
}

async function listRemoteAgentSessions(options: {
  endpoint: ControlSurfaceRemoteEndpoint
  provider: AgentProviderId
  cwd: string
  limit: number
}): Promise<ListAgentSessionsResult> {
  return await invokeOk<ListAgentSessionsResult>(options.endpoint, {
    kind: 'query',
    id: 'agent.listSessions',
    payload: {
      provider: options.provider,
      cwd: options.cwd,
      limit: options.limit,
    },
  })
}

export function registerRemoteAgentIpcHandlers(options: {
  endpointResolver: ControlSurfaceRemoteEndpointResolver
  ptyRuntime: PtyRuntime
  startupReady?: Promise<void>
  /** Answers for the agents on this computer; only for a Worker that runs here too. */
  registerInstalledAgents?: () => void
}): IpcRegistrationDisposable {
  const waitForStartupApproval = async (): Promise<void> => {
    await options.startupReady
  }

  const noteControlledSession = (sessionId: string): void => {
    if (isRemotePtyRuntime(options.ptyRuntime)) {
      options.ptyRuntime.noteSessionRolePreference(sessionId, 'controller')
    }
  }

  if (options.registerInstalledAgents) {
    options.registerInstalledAgents()
  } else {
    registerHandledIpc(
      IPC_CHANNELS.agentListInstalledProviders,
      async (): Promise<ListInstalledAgentProvidersResult> => ({
        providers: [...SELECTABLE_AGENT_PROVIDERS],
        availabilityByProvider: Object.fromEntries(
          SELECTABLE_AGENT_PROVIDERS.map(provider => [
            provider,
            {
              provider,
              command: provider === 'claude-code' ? 'claude' : provider,
              status: 'available',
              executablePath: null,
              source: null,
              diagnostics: [
                'Remote agent IPC assumes provider availability is managed by the worker.',
              ],
            },
          ]),
        ) as ListInstalledAgentProvidersResult['availabilityByProvider'],
        fetchedAt: new Date().toISOString(),
      }),
      { defaultErrorCode: 'common.unexpected' },
    )

    registerHandledIpc(
      IPC_CHANNELS.agentInstallProvider,
      async () => {
        throw createAppError('common.unavailable', {
          debugMessage: 'Agent provider installation is only available on the local desktop host.',
        })
      },
      { defaultErrorCode: 'agent.install_failed' },
    )
  }

  registerHandledIpc(
    IPC_CHANNELS.agentListSessions,
    async (_event, payload: ListAgentSessionsInput): Promise<ListAgentSessionsResult> => {
      const provider = payload?.provider as AgentProviderId
      const cwd = normalizeRequiredString(payload?.cwd, 'agent.listSessions cwd')
      const limit =
        typeof payload?.limit === 'number' && Number.isFinite(payload.limit) && payload.limit > 0
          ? Math.floor(payload.limit)
          : 20

      await waitForStartupApproval()
      const endpoint = await resolveWorkerEndpoint(options.endpointResolver)
      return await listRemoteAgentSessions({ endpoint, provider, cwd, limit })
    },
    { defaultErrorCode: 'common.unexpected' },
  )

  registerHandledIpc(
    IPC_CHANNELS.agentListModels,
    async (_event, payload: ListAgentModelsInput): Promise<ListAgentModelsResult> => {
      const provider = payload?.provider as AgentProviderId
      const fetchedAt = new Date().toISOString()
      const source =
        provider === 'claude-code'
          ? 'claude-static'
          : provider === 'opencode'
            ? 'opencode-cli'
            : provider === 'codex'
              ? 'codex-cli'
              : 'none'

      return {
        provider,
        source,
        fetchedAt,
        models: [],
        error: null,
      }
    },
    { defaultErrorCode: 'agent.list_models_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.agentLaunch,
    async (_event, payload: LaunchAgentInput): Promise<LaunchAgentResult> => {
      const cwd = normalizeRequiredString(payload?.cwd, 'agent.launch cwd')
      const provider = payload?.provider as AgentProviderId
      const model = payload?.model ?? null
      const intentMirrors = resolveManagedClaudeLaunchMirrors(payload)
      const mode = intentMirrors.mode ?? (payload?.mode === 'resume' ? 'resume' : 'new')
      const resumeSessionId =
        typeof payload?.resumeSessionId === 'string' && payload.resumeSessionId.trim().length > 0
          ? payload.resumeSessionId.trim()
          : null
      const executablePathOverride =
        typeof payload?.executablePathOverride === 'string' &&
        payload.executablePathOverride.trim().length > 0
          ? payload.executablePathOverride.trim()
          : null
      const cols =
        typeof payload?.cols === 'number' && Number.isFinite(payload.cols) && payload.cols > 0
          ? Math.floor(payload.cols)
          : null
      const rows =
        typeof payload?.rows === 'number' && Number.isFinite(payload.rows) && payload.rows > 0
          ? Math.floor(payload.rows)
          : null
      logAgentLaunchInfo('remote-ipc-received', 'Remote agent IPC received agent.launch.', {
        provider,
        mode,
        cwd,
        modelPresent: !!model,
        promptLength: typeof payload?.prompt === 'string' ? payload.prompt.length : 0,
        resumeSessionIdPresent: !!resumeSessionId,
        executablePathOverridePresent: !!executablePathOverride,
        agentFullAccess:
          typeof payload?.agentFullAccess === 'boolean' ? payload.agentFullAccess : null,
        cols,
        rows,
      })

      await waitForStartupApproval()
      const endpoint = await resolveWorkerEndpoint(options.endpointResolver)
      logAgentLaunchInfo(
        'remote-ipc-endpoint-resolved',
        'Remote agent IPC resolved worker endpoint.',
        {
          provider,
          mode,
          cwd,
          endpointHost: endpoint.hostname,
          endpointPort: endpoint.port,
        },
      )

      const launched = await invokeOk<{
        sessionId: string
        provider: AgentProviderId
        startedAt: string
        profileId: string | null
        runtimeKind: LaunchAgentResult['runtimeKind']
        managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
        managedClaudeBinding?: ManagedClaudeBindingObservation
        resumeSessionId: string | null
        effectiveModel: string | null
        command: string
        args: string[]
      }>(endpoint, {
        kind: 'command',
        id: 'session.launchAgent',
        clientFeatures: payload.clientFeatures,
        payload: {
          ...(payload.intent ? { intent: payload.intent } : {}),
          canvasNodeId: payload.canvasNodeId,
          workspaceId: payload.workspaceId,
          spaceId: payload.spaceId,
          cwd,
          prompt: typeof payload?.prompt === 'string' ? payload.prompt : '',
          provider,
          mode,
          model,
          resumeSessionId:
            'resumeSessionId' in intentMirrors ? intentMirrors.resumeSessionId : resumeSessionId,
          env: payload?.env ?? null,
          ...(executablePathOverride ? { executablePathOverride } : {}),
          agentFullAccess: payload?.agentFullAccess ?? null,
          codexReuseRunningAppServer: payload?.codexReuseRunningAppServer ?? null,
          ...(cols ? { cols } : {}),
          ...(rows ? { rows } : {}),
        },
      }).catch(error => {
        logAgentLaunchError('remote-ipc-launch-failed', 'Worker agent.launch failed.', {
          provider,
          mode,
          cwd,
          endpointHost: endpoint.hostname,
          endpointPort: endpoint.port,
          ...describeAgentLaunchError(error),
        })
        throw error
      })
      logAgentLaunchInfo('remote-ipc-launch-succeeded', 'Worker agent.launch succeeded.', {
        provider: launched.provider,
        mode,
        cwd,
        sessionId: launched.sessionId,
        command: launched.command,
        argCount: launched.args.length,
        runtimeKind: launched.runtimeKind ?? null,
        profileId: launched.profileId ?? null,
      })

      noteControlledSession(launched.sessionId)

      return {
        sessionId: launched.sessionId,
        provider: launched.provider,
        profileId: launched.profileId ?? null,
        runtimeKind: launched.runtimeKind,
        command: launched.command,
        args: launched.args,
        launchMode: mode,
        effectiveModel: launched.effectiveModel,
        resumeSessionId: launched.resumeSessionId,
        ...(launched.managedClaudeLifecycle
          ? { managedClaudeLifecycle: launched.managedClaudeLifecycle }
          : {}),
        ...(launched.managedClaudeBinding
          ? { managedClaudeBinding: launched.managedClaudeBinding }
          : {}),
      }
    },
    { defaultErrorCode: 'agent.launch_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.agentResolveResumeSession,
    async (
      _event,
      payload: ResolveAgentResumeSessionInput,
    ): Promise<ResolveAgentResumeSessionResult> => {
      const provider = payload?.provider as AgentProviderId
      const cwd = normalizeRequiredString(payload?.cwd, 'agent.resolveResumeSession cwd')
      const startedAt = normalizeRequiredString(
        payload?.startedAt,
        'agent.resolveResumeSession startedAt',
      )

      await waitForStartupApproval()
      const endpoint = await resolveWorkerEndpoint(options.endpointResolver)
      const lookup = await resolveAgentSessionIdForLookup({ endpoint, provider, cwd, startedAt })
      if (!lookup) {
        return { resumeSessionId: null }
      }

      const final = await invokeOk<{ resumeSessionId: string | null }>(endpoint, {
        kind: 'query',
        id: 'session.finalMessage',
        payload: { sessionId: lookup.sessionId },
      })

      return { resumeSessionId: final.resumeSessionId ?? null }
    },
    { defaultErrorCode: 'agent.resume_session_resolve_failed' },
  )

  registerHandledIpc(
    IPC_CHANNELS.agentReadLastMessage,
    async (_event, payload: ReadAgentLastMessageInput): Promise<ReadAgentLastMessageResult> => {
      const provider = payload?.provider as AgentProviderId
      const cwd = normalizeRequiredString(payload?.cwd, 'agent.readLastMessage cwd')
      const startedAt = normalizeRequiredString(
        payload?.startedAt,
        'agent.readLastMessage startedAt',
      )
      normalizeStartedAtMs(startedAt)
      const requestedSessionId =
        payload?.sessionId === null || payload?.sessionId === undefined
          ? null
          : normalizeRequiredString(payload.sessionId, 'agent.readLastMessage sessionId')

      await waitForStartupApproval()
      const endpoint = await resolveWorkerEndpoint(options.endpointResolver)
      const sessionId =
        requestedSessionId ??
        (await resolveAgentSessionIdForLookup({ endpoint, provider, cwd, startedAt }))?.sessionId
      if (!sessionId) {
        return { message: null }
      }

      const final = await invokeOk<{ message: string | null }>(endpoint, {
        kind: 'query',
        id: 'session.finalMessage',
        payload: { sessionId },
      })

      return { message: final.message ?? null }
    },
    { defaultErrorCode: 'agent.read_last_message_failed' },
  )

  return {
    dispose: () => {
      ipcMain.removeHandler(IPC_CHANNELS.agentListSessions)
      ipcMain.removeHandler(IPC_CHANNELS.agentListModels)
      ipcMain.removeHandler(IPC_CHANNELS.agentListInstalledProviders)
      ipcMain.removeHandler(IPC_CHANNELS.agentInstallProvider)
      ipcMain.removeHandler(IPC_CHANNELS.agentLaunch)
      ipcMain.removeHandler(IPC_CHANNELS.agentResolveResumeSession)
      ipcMain.removeHandler(IPC_CHANNELS.agentReadLastMessage)
    },
  }
}
