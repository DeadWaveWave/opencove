import { assertProviderInitialPrompt } from '@contexts/agent/domain/providerInitialPromptPolicy'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import type {
  ManagedClaudeLaunchIntent,
  ManagedClaudeLifecycleReceipt,
} from '@shared/contracts/managedClaudeLaunch'
import type { Node } from '@xyflow/react'
import { toFileUri } from '@contexts/filesystem/domain'
import type { LaunchAgentSessionResult, TerminalRuntimeKind } from '@shared/contracts/dto'
import { resolveAgentNodeMinSize } from '@contexts/workspace/domain/workspaceNodeSizing'
import type { TerminalPtyGeometryDisplayMetrics } from '@contexts/workspace/domain/terminalPtyGeometry'
import type { AgentNodeData, TerminalNodeData } from '../../../types'
import { toAppErrorDescriptor } from '@shared/errors/appError'
import { resolvedRuntimeSessionId } from '../../../utils/resolvedRuntimeSessionId'
import { killPreparedSession } from '../../../utils/terminalPreparationApi'
import { invalidateCachedTerminalScreenState } from '../../terminalNode/screenStateCache'
import { resolveAgentLaunchGeometryForFrame } from './agentLaunchGeometry'
import { logTerminalLaunchGeometryDiagnostics } from './terminalLaunchDiagnostics'
import type { NodeWorkerBinding } from '@shared/types/nodeWorkerBinding'

export type AgentRuntimeNode = Node<TerminalNodeData> & {
  data: TerminalNodeData & {
    kind: 'agent'
    agent: AgentNodeData
  }
}

export interface AgentNodeLaunchOverrides {
  executionDirectory?: string
  expectedDirectory?: string | null
  /** `null`: the folder and the Space say where it starts, not where the window ran before. */
  workerBinding?: NodeWorkerBinding | null
  prompt?: string
}

export interface RelaunchAgentNodeOptions extends AgentNodeLaunchOverrides {
  nodeId: string
  mode: 'new' | 'resume'
  intent?: ManagedClaudeLaunchIntent
  resumeSessionId?: string | null
  startedAtOverride?: string
}

/** A request of the relaunch got no answer: the window says so, and `unanswered` is its error. */
export interface UnansweredRelaunch {
  unanswered: unknown
}

export interface AgentRuntimeLaunchResult {
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
  sessionId: string
  profileId: string | null | undefined
  runtimeKind: TerminalRuntimeKind | undefined
  effectiveModel: string | null
  resumeSessionId: string | null
  startedAt: string
  executionDirectory: string
  terminalGeometry: { cols: number; rows: number }
  frameSize: { width: number; height: number }
  workerBinding: NodeWorkerBinding
}

export function findAgentNode(
  nodeId: string,
  nodes: Node<TerminalNodeData>[],
): AgentRuntimeNode | null {
  const node = nodes.find(item => item.id === nodeId)
  if (!node || node.data.kind !== 'agent' || !node.data.agent) {
    return null
  }

  return node as AgentRuntimeNode
}

export function normalizeOptionalString(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()
  return normalized.length > 0 ? normalized : null
}

export function resolveAgentRuntimeLaunchFrameSize(node: AgentRuntimeNode): {
  width: number
  height: number
} {
  const minSize = resolveAgentNodeMinSize(node.data.agent.provider)

  return {
    width: Math.max(node.data.width, minSize.width),
    height: Math.max(node.data.height, minSize.height),
  }
}

export async function launchAgentRuntime({
  node,
  intent,
  mountId,
  mergedEnv,
  mode,
  executionDirectory,
  prompt = node.data.agent.prompt,
  resumeSessionId,
  agentFullAccess,
  codexReuseRunningAppServer,
  defaultTerminalProfileId,
  executablePathOverride,
  terminalFontSize,
  terminalDisplayMetrics,
}: {
  node: AgentRuntimeNode
  intent?: ManagedClaudeLaunchIntent
  mountId: string | null
  mergedEnv: Record<string, string>
  mode: 'new' | 'resume'
  executionDirectory: string
  prompt?: string
  resumeSessionId: string | null
  agentFullAccess: boolean
  codexReuseRunningAppServer: boolean
  defaultTerminalProfileId: string | null
  executablePathOverride: string | null
  terminalFontSize: number
  terminalDisplayMetrics: TerminalPtyGeometryDisplayMetrics
}): Promise<AgentRuntimeLaunchResult> {
  const frameSize = resolveAgentRuntimeLaunchFrameSize(node)
  const launchGeometry = resolveAgentLaunchGeometryForFrame({
    frameSize,
    terminalFontSize,
    terminalDisplayMetrics,
  })
  logTerminalLaunchGeometryDiagnostics({
    event: 'agent-runtime-relaunch',
    source: 'launchAgentRuntime',
    provider: node.data.agent.provider,
    mode,
    frameSize: launchGeometry.frameSize,
    terminalGeometry: launchGeometry.terminalGeometry,
    terminalFontSize,
    terminalDisplayMetrics,
    mountId,
  })

  if (mountId) {
    const cwd = executionDirectory.trim()
    const cwdUri = cwd.length > 0 ? toFileUri(cwd) : null
    const launched = await window.opencoveApi.controlSurface.invoke<LaunchAgentSessionResult>({
      kind: 'command',
      id: 'session.launchAgentInMount',
      clientFeatures: { managedClaudeResumeBindingV1: true },
      payload: {
        ...(intent ? { intent } : {}),
        canvasNodeId: node.id,
        mountId,
        cwdUri,
        prompt,
        provider: node.data.agent.provider,
        mode,
        model: node.data.agent.model,
        resumeSessionId: mode === 'resume' ? resumeSessionId : null,
        ...(executablePathOverride ? { executablePathOverride } : {}),
        ...(Object.keys(mergedEnv).length > 0 ? { env: mergedEnv } : {}),
        agentFullAccess: node.data.agent.agentFullAccess ?? agentFullAccess,
        codexReuseRunningAppServer,
        cols: launchGeometry.terminalGeometry.cols,
        rows: launchGeometry.terminalGeometry.rows,
      },
    })

    return {
      managedClaudeLifecycle: launched.managedClaudeLifecycle,
      sessionId: launched.sessionId,
      profileId: launched.profileId,
      runtimeKind: launched.runtimeKind ?? undefined,
      effectiveModel: launched.effectiveModel,
      resumeSessionId: launched.managedClaudeLifecycle
        ? launched.managedClaudeLifecycle.binding.tuple.resumeSessionId
        : mode === 'resume'
          ? resumeSessionId
          : (launched.resumeSessionId ?? null),
      startedAt: launched.startedAt,
      executionDirectory: launched.executionContext.workingDirectory,
      terminalGeometry: launchGeometry.terminalGeometry,
      frameSize: launchGeometry.frameSize,
      workerBinding: {
        endpointId: launched.executionContext.endpoint.endpointId,
        mountId: launched.executionContext.mountId,
      },
    }
  }

  const launched = await window.opencoveApi.agent.launch({
    clientFeatures: { managedClaudeResumeBindingV1: true },
    ...(intent ? { intent } : {}),
    canvasNodeId: node.id,
    provider: node.data.agent.provider,
    cwd: executionDirectory,
    profileId: node.data.profileId ?? defaultTerminalProfileId,
    prompt,
    mode,
    model: node.data.agent.model,
    resumeSessionId: mode === 'resume' ? resumeSessionId : null,
    ...(executablePathOverride ? { executablePathOverride } : {}),
    ...(Object.keys(mergedEnv).length > 0 ? { env: mergedEnv } : {}),
    agentFullAccess: node.data.agent.agentFullAccess ?? agentFullAccess,
    codexReuseRunningAppServer,
    cols: launchGeometry.terminalGeometry.cols,
    rows: launchGeometry.terminalGeometry.rows,
  })

  return {
    managedClaudeLifecycle: launched.managedClaudeLifecycle,
    sessionId: launched.sessionId,
    profileId: launched.profileId,
    runtimeKind: launched.runtimeKind,
    effectiveModel: launched.effectiveModel,
    resumeSessionId: launched.managedClaudeLifecycle
      ? launched.managedClaudeLifecycle.binding.tuple.resumeSessionId
      : mode === 'resume'
        ? resumeSessionId
        : (launched.resumeSessionId ?? null),
    startedAt: new Date().toISOString(),
    executionDirectory,
    terminalGeometry: launchGeometry.terminalGeometry,
    frameSize: launchGeometry.frameSize,
    workerBinding: { endpointId: 'local', mountId: null },
  }
}

type UpdateNodes = (
  updater: (nodes: Node<TerminalNodeData>[]) => Node<TerminalNodeData>[],
  options?: { syncLayout?: boolean },
) => void

/**
 * Refusal is feedback, not a runtime failure: preserve the existing runtime and its state.
 * `before` is that state when the launch, which shows the window as restoring, was sent already.
 */
export function setAgentRelaunchRefusal(
  nodeId: string,
  message: string,
  updateNodes: UpdateNodes,
  before?: TerminalNodeData,
): void {
  updateNodes(
    previous =>
      previous.map(item =>
        item.id === nodeId
          ? {
              ...item,
              data: {
                ...item.data,
                ...(before && item.data.status === 'restoring'
                  ? {
                      status: before.status,
                      endedAt: before.endedAt,
                      exitCode: before.exitCode,
                      recoveryIssue: before.recoveryIssue ?? null,
                    }
                  : {}),
                lastError: message,
              },
            }
          : item,
      ),
    { syncLayout: false },
  )
}

/**
 * A request of the relaunch got no answer. A start that may have happened leaves the window without a
 * session, as the recovery does (`oldSessionEnded`); nothing starts in its place.
 */
export function setAgentSessionUnconfirmed(
  nodeId: string,
  message: string,
  { oldSessionEnded }: { oldSessionEnded: boolean },
  updateNodes: UpdateNodes,
): void {
  updateNodes(
    previous =>
      previous.map(item =>
        item.id === nodeId
          ? {
              ...item,
              data: {
                ...item.data,
                ...(oldSessionEnded ? { sessionId: '' } : {}),
                status: item.data.status === 'restoring' ? ('standby' as const) : item.data.status,
                lastError: message,
                recoveryIssue: 'session_unconfirmed' as const,
              },
            }
          : item,
      ),
    { syncLayout: false },
  )
}

/**
 * Ends the session that a relaunch replaces. A window that waits for its restore holds none, but the
 * session from before may still run; a Worker that started since does not know it.
 */
export async function endSessionBeforeRelaunch({ id, data }: AgentRuntimeNode): Promise<void> {
  const sessionId = resolvedRuntimeSessionId(data)
  if (!sessionId) {
    return
  }
  try {
    await killPreparedSession(sessionId)
  } catch (error) {
    if (data.sessionId || toAppErrorDescriptor(error).code !== 'session.not_found') {
      throw error
    }
  }
  invalidateCachedTerminalScreenState(id, sessionId)
}

export function preflightAgentRelaunch(
  nodeId: string,
  mode: 'new' | 'resume',
  launchData: AgentNodeData,
  updateNodes: UpdateNodes,
): boolean {
  if (mode === 'resume') {
    return true
  }
  try {
    assertProviderInitialPrompt(launchData.provider, launchData.prompt)
    return true
  } catch (error) {
    setAgentRelaunchRefusal(nodeId, toErrorMessage(error), updateNodes)
    return false
  }
}
