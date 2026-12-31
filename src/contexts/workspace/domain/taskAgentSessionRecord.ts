import { isAgentProviderId, type AgentProviderId } from '../../../shared/contracts/dto/agent'
import type {
  PersistedAgentRuntimeStatus,
  PersistedTaskAgentSessionRecord,
} from '../../../shared/contracts/persistedAppState'
import { clearResumeSessionBinding, isResumeSessionBindingVerified } from '@contexts/agent/domain'

/** A past session can go on when its conversation is confirmed and OpenCove still has its agent. */
export function isResumableTaskAgentSession<
  TRecord extends {
    provider: PersistedTaskAgentSessionRecord['provider']
    resumeSessionId: string | null
    resumeSessionIdVerified?: boolean
  },
>(record: TRecord): record is TRecord & { provider: AgentProviderId } {
  return isResumeSessionBindingVerified(record) && isAgentProviderId(record.provider)
}

/** What the record needs of a window, in the shape both the renderer and the Worker hold it. */
export interface TaskAgentSessionRecordTarget {
  kind: string
  status: string | null
  startedAt: string | null
  endedAt: string | null
  exitCode: number | null
  agent: {
    provider: PersistedTaskAgentSessionRecord['provider']
    prompt?: string
    model?: string | null
    effectiveModel?: string | null
    executionDirectory: string
    taskId?: string | null
    resumeSessionId?: string | null
    resumeSessionIdVerified?: boolean
  } | null
}

/**
 * The history entry a linked task keeps when its agent window is closed. One rule for every way a
 * window is closed (the app's Close and the Worker's node.delete, hence `agent stop`).
 * A window whose process was still active is recorded as `stopped` without an exit code.
 */
export function createTaskAgentSessionRecord(
  target: TaskAgentSessionRecordTarget,
  now: string,
  createId: () => string,
): PersistedTaskAgentSessionRecord | null {
  if (target.kind !== 'agent' || !target.agent?.taskId) {
    return null
  }
  const { agent } = target
  const boundDirectory = agent.executionDirectory
  const startedAt = target.startedAt ?? now
  const shouldMarkStopped =
    target.status === 'running' || target.status === 'standby' || target.status === 'restoring'
  const resumeBinding = isResumeSessionBindingVerified({
    resumeSessionId: agent.resumeSessionId ?? null,
    resumeSessionIdVerified: agent.resumeSessionIdVerified,
  })
    ? { resumeSessionId: agent.resumeSessionId, resumeSessionIdVerified: true }
    : clearResumeSessionBinding()

  return {
    id: createId(),
    provider: agent.provider,
    ...resumeBinding,
    prompt: agent.prompt ?? '',
    model: agent.model,
    effectiveModel: agent.effectiveModel,
    boundDirectory,
    lastDirectory: boundDirectory,
    createdAt: startedAt,
    lastRunAt: startedAt,
    endedAt: target.endedAt ?? now,
    exitCode: shouldMarkStopped ? null : target.exitCode,
    status: shouldMarkStopped
      ? 'stopped'
      : ((target.status ?? 'exited') as PersistedAgentRuntimeStatus),
  }
}
