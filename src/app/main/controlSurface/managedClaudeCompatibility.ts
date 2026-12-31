import type { ControlSurfaceContext } from './types'
import type { PersistenceStore } from '../../../platform/persistence/sqlite/PersistenceStore'
import { createAppError } from '../../../shared/errors/appError'

/**
 * The Worker keeps which conversation a Claude node resumes. A caller has to say that it knows
 * this before it launches, recovers or stops such an agent.
 */
export function assertManagedClaudeMutationAllowed(
  ctx: ControlSurfaceContext,
  nodeId: string,
): void {
  // @compat managed-claude-undeclared-client
  if (!ctx.clientFeatures?.managedClaudeResumeBindingV1) {
    throw createAppError('agent.managed_launch_rejected', {
      details: { nodeId, reason: 'clientUpgradeRequired' },
      debugMessage: 'Update OpenCove and reload this window before controlling this agent.',
    })
  }
}

/** A snapshot returned across an await cannot authorize an effect on a node's old runtime. */
export function assertNodeRuntimeBindingCurrent(
  store: PersistenceStore,
  targetNodeId: string,
  sessionId: string,
): void {
  if (store.observeManagedClaudeNode) {
    const current = store.observeManagedClaudeNode(targetNodeId)
    if (current.retired || current.nodeRuntimeSessionId !== sessionId) {
      throw createAppError('common.invalid_input', {
        debugMessage:
          'This node now uses a different session. Refresh the node before trying again.',
      })
    }
  }
}

/** Synchronous ledger lookup immediately before an exact-runtime public kill. */
export function assertManagedClaudeStopAllowed(
  ctx: ControlSurfaceContext,
  store: PersistenceStore,
  sessionId: string,
  targetNodeId?: string,
): void {
  if (targetNodeId) {
    assertNodeRuntimeBindingCurrent(store, targetNodeId, sessionId)
  }
  const nodeId = store.managedClaudeNodeIdForRuntime?.(sessionId)
  if (targetNodeId && nodeId && nodeId !== targetNodeId) {
    throw createAppError('common.invalid_input', {
      debugMessage: 'Node session changed before stop; read it again.',
    })
  }
  if (nodeId) {
    assertManagedClaudeMutationAllowed(ctx, nodeId)
  }
}

/**
 * For a launch that keeps no binding, such as one of another provider: while it runs, the node may
 * be deleted or another launch may take it over.
 */
export function guardUnmanagedLaunchContext(
  ctx: ControlSurfaceContext,
  store: PersistenceStore,
  nodeId: string,
): ControlSurfaceContext {
  return {
    ...ctx,
    assertActive: () => {
      ctx.assertActive?.()
      const observed = store.observeManagedClaudeNode?.(nodeId)
      if (observed?.retired) {
        throw createAppError('agent.managed_launch_rejected', {
          details: { nodeId, reason: 'nodeGone' },
        })
      }
      if (observed?.binding) {
        throw createAppError('agent.managed_launch_rejected', {
          details: { nodeId, reason: 'conflict' },
        })
      }
    },
  }
}
