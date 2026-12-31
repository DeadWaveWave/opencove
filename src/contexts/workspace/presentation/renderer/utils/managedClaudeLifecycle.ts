import { createAppError } from '@shared/errors/appError'
import type {
  GetManagedClaudeBindingResult,
  ManagedClaudeBindingObservation,
  ManagedClaudeLifecycleReceipt,
} from '@shared/contracts/managedClaudeLaunch'
import { resolvedRuntimeSessionId } from './resolvedRuntimeSessionId'

function mayHaveBinding(provider?: string): boolean {
  return provider === 'claude-code' && Boolean(window.opencoveApi?.controlSurface?.invoke)
}

async function readOwnership(nodeId: string): Promise<GetManagedClaudeBindingResult> {
  const result = await window.opencoveApi.controlSurface.invoke<GetManagedClaudeBindingResult>({
    kind: 'query',
    id: 'node.managedClaudeBinding',
    payload: { nodeId },
  })
  if (!result || typeof result.retired !== 'boolean' || result.managedClaudeBinding === undefined) {
    throw createAppError('persistence.unavailable')
  }
  if (result.retired) {
    throw createAppError('agent.managed_launch_rejected', {
      details: { nodeId, reason: 'nodeGone' },
    })
  }
  return result
}

export async function cleanupFailedNodePlacement(input: {
  sessionId: string
  managedClaudeLifecycle?: ManagedClaudeLifecycleReceipt
}): Promise<void> {
  if (!input.managedClaudeLifecycle) {
    await window.opencoveApi.pty.kill({ sessionId: input.sessionId })
    return
  }
  await window.opencoveApi.controlSurface.invoke({
    kind: 'command',
    id: 'session.cleanupUnreferenced',
    payload: { sessionId: input.sessionId },
  })
}

/** Query durable ownership at interaction start; never infer it from renderer metadata. */
export async function readManagedClaudeBinding(
  nodeId: string,
  provider?: string,
): Promise<ManagedClaudeBindingObservation | null> {
  if (!mayHaveBinding(provider)) {
    return null
  }
  const result = await readOwnership(nodeId)
  return result.managedClaudeBinding
}

/** Whether the session `binding` names goes on: the Worker moves the binding before it ends one. */
export async function isManagedClaudeRuntimeKept(
  binding: ManagedClaudeBindingObservation,
  provider: string,
): Promise<boolean> {
  try {
    const current = await readManagedClaudeBinding(binding.nodeId, provider)
    return (
      binding.runtimeSessionId !== null &&
      current?.runtimeSessionId === binding.runtimeSessionId &&
      current.activationId === binding.activationId
    )
  } catch {
    return false
  }
}

export async function killUnownedNodeRuntime(node: {
  id: string
  data: Parameters<typeof resolvedRuntimeSessionId>[0] & { agent?: { provider: string } | null }
}): Promise<void> {
  const sessionId = resolvedRuntimeSessionId(node.data)
  if (!sessionId) {
    return
  }
  if (!mayHaveBinding(node.data.agent?.provider)) {
    await window.opencoveApi.pty.kill({ sessionId })
    return
  }
  // A failed ownership read cannot authorize speculative deletion cleanup.
  const binding = await readManagedClaudeBinding(node.id, node.data.agent?.provider)
  if (!binding) {
    await window.opencoveApi.pty.kill({ sessionId })
  }
}

/** Task reuse needs the saved directory before it can persist any display/relationship edits. */
export async function readManagedClaudeExecutionContext(
  nodeId: string,
  provider?: string,
): Promise<{ binding: ManagedClaudeBindingObservation; executionDirectory: string | null } | null> {
  if (!mayHaveBinding(provider)) {
    return null
  }
  const result = await readOwnership(nodeId)
  if (!result.managedClaudeBinding) {
    return null
  }
  return {
    binding: result.managedClaudeBinding,
    executionDirectory: result.executionDirectory,
  }
}
