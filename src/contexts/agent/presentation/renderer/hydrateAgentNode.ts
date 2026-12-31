import type { Node } from '@xyflow/react'
import type {
  AgentNodeData,
  TerminalNodeData,
} from '@contexts/workspace/presentation/renderer/types'
import { translate } from '@app/renderer/i18n'
import { toAgentNodeTitle, toFailureMessage } from '@app/renderer/shell/utils/format'
import {
  clearResumeSessionBinding,
  isResumeSessionBindingVerified,
  resolveLaunchedAgentResumeBinding,
} from '@contexts/agent/domain/agentResumeBinding'
import { resolveInitialAgentRuntimeStatus } from '@contexts/agent/domain/agentRuntimeStatus'
import {
  resolveAgentExecutablePathOverride,
  resolveAgentLaunchEnv,
  type AgentSettings,
} from '@contexts/settings/domain/agentSettings'
import {
  resolveAgentNodeMinSize,
  resolveNodeInitialTerminalPtyGeometry,
} from '@contexts/workspace/domain'
import { isRemoteNodeWorkerBinding } from '@shared/types/nodeWorkerBinding'

interface HydrateAgentNodeInput {
  node: Node<TerminalNodeData>
  workspacePath: string
  agentSettings: AgentSettings
}

interface FailedAgentFallbackInput {
  node: Node<TerminalNodeData>
  cwd: string
  agent: AgentNodeData
  profileId?: string | null
  errorMessage: string
  geometry: { cols: number; rows: number }
}

async function fallbackToFailedAgentTerminal({
  node,
  cwd,
  agent,
  profileId,
  errorMessage,
  geometry,
}: FailedAgentFallbackInput): Promise<Node<TerminalNodeData>> {
  const now = new Date().toISOString()

  try {
    const fallback = await window.opencoveApi.pty.spawn({
      canvasNodeId: node.id,
      cwd,
      ...(profileId ? { profileId } : {}),
      ...geometry,
    })

    return {
      ...node,
      data: {
        ...node.data,
        sessionId: fallback.sessionId,
        status: 'failed' as const,
        endedAt: now,
        exitCode: null,
        lastError: errorMessage,
        scrollback: node.data.scrollback,
        agent,
      },
    }
  } catch (fallbackError) {
    return {
      ...node,
      data: {
        ...node.data,
        sessionId: '',
        status: 'failed' as const,
        endedAt: now,
        exitCode: null,
        lastError: [
          errorMessage,
          toFailureMessage(fallbackError, message =>
            translate('messages.fallbackTerminalFailed', { message }),
          ),
        ].join(' '),
        scrollback: node.data.scrollback,
        agent,
      },
    }
  }
}

async function resolvePendingResumeSessionId(node: Node<TerminalNodeData>): Promise<string | null> {
  if (node.data.kind !== 'agent' || !node.data.agent) {
    return null
  }

  if (typeof node.data.startedAt !== 'string' || node.data.startedAt.trim().length === 0) {
    return null
  }

  const resolveResumeSessionId = window.opencoveApi.agent.resolveResumeSessionId
  if (typeof resolveResumeSessionId !== 'function') {
    return null
  }

  try {
    const result = await resolveResumeSessionId({
      provider: node.data.agent.provider,
      cwd: node.data.agent.executionDirectory,
      startedAt: node.data.startedAt,
    })

    return typeof result.resumeSessionId === 'string' && result.resumeSessionId.trim().length > 0
      ? result.resumeSessionId
      : null
  } catch {
    return null
  }
}

export async function hydrateAgentNode({
  node,
  workspacePath: _workspacePath,
  agentSettings,
}: HydrateAgentNodeInput): Promise<Node<TerminalNodeData>> {
  if (node.data.kind !== 'agent' || !node.data.agent) {
    return node
  }

  if (isRemoteNodeWorkerBinding(node.data.workerBinding)) {
    return {
      ...node,
      data: {
        ...node.data,
        sessionId: '',
        status:
          node.data.status === 'running' ||
          node.data.status === 'restoring' ||
          node.data.status === 'standby'
            ? 'standby'
            : node.data.status,
        endedAt: null,
        lastError: null,
        recoveryIssue: 'remote_worker_unavailable',
      },
    }
  }

  const hasRecoverableAgentStatus = node.data.status !== 'stopped'

  const resolvedPendingResumeSessionId =
    hasRecoverableAgentStatus && !isResumeSessionBindingVerified(node.data.agent)
      ? await resolvePendingResumeSessionId(node)
      : null

  const sanitizedAgent = resolvedPendingResumeSessionId
    ? {
        ...node.data.agent,
        resumeSessionId: resolvedPendingResumeSessionId,
        resumeSessionIdVerified: true,
      }
    : isResumeSessionBindingVerified(node.data.agent)
      ? node.data.agent
      : {
          ...node.data.agent,
          ...clearResumeSessionBinding(),
        }

  const shouldAutoResumeAgent =
    hasRecoverableAgentStatus && isResumeSessionBindingVerified(sanitizedAgent)
  const shouldRelaunchBlankAgent =
    hasRecoverableAgentStatus &&
    !isResumeSessionBindingVerified(sanitizedAgent) &&
    sanitizedAgent.prompt.trim().length === 0
  // Agent frames are at least the agent minimum size, as on the Worker's restore path (#905).
  const geometry = resolveNodeInitialTerminalPtyGeometry({
    minSize: resolveAgentNodeMinSize(),
    width: node.data.width,
    height: node.data.height,
    terminalGeometry: node.data.terminalGeometry,
    terminalFontSize: agentSettings.terminalFontSize,
  })
  const terminalProfileId = node.data.profileId ?? agentSettings.defaultTerminalProfileId ?? null
  const agentFullAccess = node.data.agent?.agentFullAccess ?? agentSettings.agentFullAccess
  const codexReuseRunningAppServer = agentSettings.codexReuseRunningAppServer
  const env = resolveAgentLaunchEnv(agentSettings, sanitizedAgent.provider)
  const executablePathOverride = resolveAgentExecutablePathOverride(
    agentSettings,
    sanitizedAgent.provider,
  )

  if (shouldAutoResumeAgent) {
    try {
      const restoredAgent = await window.opencoveApi.agent.launch({
        canvasNodeId: node.id,
        provider: sanitizedAgent.provider,
        cwd: sanitizedAgent.executionDirectory,
        profileId: terminalProfileId,
        prompt: sanitizedAgent.prompt,
        mode: 'resume',
        model: sanitizedAgent.model,
        resumeSessionId: sanitizedAgent.resumeSessionId,
        ...(executablePathOverride ? { executablePathOverride } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        agentFullAccess,
        codexReuseRunningAppServer,
        ...geometry,
      })

      return {
        ...node,
        data: {
          ...node.data,
          sessionId: restoredAgent.sessionId,
          profileId: restoredAgent.profileId,
          runtimeKind: restoredAgent.runtimeKind,
          title: toAgentNodeTitle(sanitizedAgent.provider, restoredAgent.effectiveModel),
          status:
            restoredAgent.launchMode === 'resume'
              ? ('standby' as const)
              : resolveInitialAgentRuntimeStatus(sanitizedAgent.prompt),
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: node.data.scrollback,
          startedAt: node.data.startedAt ?? new Date().toISOString(),
          agent: {
            ...sanitizedAgent,
            effectiveModel: restoredAgent.effectiveModel,
            launchMode: restoredAgent.launchMode,
            resumeSessionId: sanitizedAgent.resumeSessionId,
            resumeSessionIdVerified: true,
          },
        },
      }
    } catch (error) {
      return fallbackToFailedAgentTerminal({
        node,
        cwd: sanitizedAgent.executionDirectory,
        agent: sanitizedAgent,
        profileId: terminalProfileId,
        geometry,
        errorMessage: toFailureMessage(error, message =>
          translate('messages.agentResumeFailed', { message }),
        ),
      })
    }
  }

  if (shouldRelaunchBlankAgent) {
    try {
      const relaunchedAgent = await window.opencoveApi.agent.launch({
        canvasNodeId: node.id,
        provider: sanitizedAgent.provider,
        cwd: sanitizedAgent.executionDirectory,
        profileId: terminalProfileId,
        prompt: sanitizedAgent.prompt,
        mode: 'new',
        model: sanitizedAgent.model,
        ...(executablePathOverride ? { executablePathOverride } : {}),
        ...(Object.keys(env).length > 0 ? { env } : {}),
        agentFullAccess,
        codexReuseRunningAppServer,
        ...geometry,
      })

      return {
        ...node,
        data: {
          ...node.data,
          sessionId: relaunchedAgent.sessionId,
          profileId: relaunchedAgent.profileId,
          runtimeKind: relaunchedAgent.runtimeKind,
          title: toAgentNodeTitle(sanitizedAgent.provider, relaunchedAgent.effectiveModel),
          status: resolveInitialAgentRuntimeStatus(sanitizedAgent.prompt),
          startedAt: new Date().toISOString(),
          endedAt: null,
          exitCode: null,
          lastError: null,
          scrollback: null,
          agent: {
            ...sanitizedAgent,
            effectiveModel: relaunchedAgent.effectiveModel,
            launchMode: relaunchedAgent.launchMode,
            ...resolveLaunchedAgentResumeBinding(
              sanitizedAgent.provider,
              'new',
              relaunchedAgent.resumeSessionId,
            ),
          },
        },
      }
    } catch (error) {
      return fallbackToFailedAgentTerminal({
        node,
        cwd: sanitizedAgent.executionDirectory,
        agent: sanitizedAgent,
        profileId: terminalProfileId,
        geometry,
        errorMessage: toFailureMessage(error, message =>
          translate('messages.agentLaunchFailed', { message }),
        ),
      })
    }
  }

  try {
    const spawned = await window.opencoveApi.pty.spawn({
      canvasNodeId: node.id,
      cwd: sanitizedAgent.executionDirectory,
      profileId: terminalProfileId ?? undefined,
      ...geometry,
    })

    return {
      ...node,
      data: {
        ...node.data,
        sessionId: spawned.sessionId,
        profileId: spawned.profileId ?? terminalProfileId,
        runtimeKind: spawned.runtimeKind ?? node.data.runtimeKind,
        lastError: null,
        agent: sanitizedAgent,
      },
    }
  } catch (error) {
    return fallbackToFailedAgentTerminal({
      node,
      cwd: sanitizedAgent.executionDirectory,
      agent: sanitizedAgent,
      profileId: terminalProfileId,
      geometry,
      errorMessage: toFailureMessage(error, message =>
        translate('messages.terminalLaunchFailed', { message }),
      ),
    })
  }
}
