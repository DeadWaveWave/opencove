import {
  assertManagedClaudeStopAllowed,
  assertNodeRuntimeBindingCurrent,
} from '../managedClaudeCompatibility'
import { registerOperation } from '../registerOperation'
import {
  sessionStopNodeOperation,
  sessionWriteNodeOperation,
} from '@shared/contracts/controlSurface/operations/domains/session'
import { createAppError } from '../../../../shared/errors/appError'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import { findNodeForNodeControl } from '../../../../contexts/workspace/application/nodeControl/nodeDtos'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import type { MultiEndpointPtyRuntime } from '../ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamHub } from '../ptyStream/ptyStreamHub'

/**
 * Self-protection at the owning layer, the same refusal as node.delete: a session grant stops its
 * own node or session only with includingSelf. Other callers (the person, plugins) are not a self.
 */
function assertNotCallerUnlessIncluded(
  ctx: ControlSurfaceContext,
  input: { nodeId: string; sessionId: string; includingSelf?: boolean },
): void {
  const auth = ctx.requestAuth
  if (auth?.kind !== 'session-grant' || input.includingSelf) {
    return
  }
  const { nodeId, sessionId } = auth.grant
  if (nodeId !== input.nodeId && sessionId !== input.sessionId) {
    return
  }
  // Not an authorization failure: the caller may stop itself once it says so explicitly.
  throw createAppError('common.invalid_input', {
    debugMessage: `This is your own terminal (${input.nodeId}); stopping it would end you. Nothing was changed. Pass includingSelf (CLI: --including-self) to stop it anyway.`,
    details: { reason: 'including_self_required', nodeId: input.nodeId },
  })
}

/** Exact durable node -> current PTY binding, rechecked after queued readiness work. */
export function registerSessionInputHandlers(
  control: ControlSurface,
  deps: {
    getPersistenceStore(): Promise<PersistenceStore>
    ptyStreamHub: PtyStreamHub
    ptyRuntime: Pick<MultiEndpointPtyRuntime, 'kill'>
  },
) {
  async function binding(nodeId: string, store: PersistenceStore) {
    const state = normalizePersistedAppState(await store.readAppState())
    const node = state ? findNodeForNodeControl(state.workspaces, nodeId)?.node : null
    if (!node || !['agent', 'terminal'].includes(node.kind) || !node.sessionId) {
      throw createAppError('session.not_found')
    }
    return { sessionId: node.sessionId }
  }
  registerOperation(control, sessionStopNodeOperation, {
    async handle(ctx, input) {
      assertNotCallerUnlessIncluded(ctx, input)
      const store = await deps.getPersistenceStore()
      const bound = await binding(input.nodeId, store)
      if (bound.sessionId !== input.sessionId) {
        throw createAppError('common.invalid_input', {
          debugMessage: 'Node session changed before stop; read it again.',
        })
      }
      // No await between the final binding check and the local runtime side effect.
      ctx.assertActive?.()
      assertManagedClaudeStopAllowed(ctx, store, input.sessionId, input.nodeId)
      // Before the kill: the exit it causes is not the process's own (terminal run `stopped`).
      deps.ptyStreamHub.noteStopRequested?.(input.sessionId)
      deps.ptyRuntime.kill(input.sessionId)
      return { nodeId: input.nodeId, sessionId: input.sessionId, requested: true, stopped: true }
    },
    defaultErrorCode: 'terminal.kill_failed',
  })
  registerOperation(control, sessionWriteNodeOperation, {
    async handle(ctx, input) {
      const sessionId = input.sessionId
      const store = await deps.getPersistenceStore()
      if ((await binding(input.nodeId, store)).sessionId !== sessionId) {
        throw new Error('Node session changed before input; read it again.')
      }
      await deps.ptyStreamHub.writeAutomation({
        sessionId,
        data: input.data,
        assertActive: () => {
          ctx.assertActive?.()
          assertNodeRuntimeBindingCurrent(store, input.nodeId, sessionId)
        },
        validateBinding: async () => {
          if ((await binding(input.nodeId, store)).sessionId !== sessionId) {
            throw new Error('Node session changed before input; read it again.')
          }
        },
      })
      return { nodeId: input.nodeId, sessionId, accepted: true }
    },
    defaultErrorCode: 'common.invalid_input',
  })
}
