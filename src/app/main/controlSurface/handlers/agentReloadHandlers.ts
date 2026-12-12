import {
  agentReloadClaimOperation,
  agentReloadCompleteOperation,
  agentReloadOperation,
} from '../../../../shared/contracts/controlSurface/operations/domains/agent'
import type { SyncEventPayload } from '../../../../shared/contracts/dto'
import type { AgentReloadResult } from '../../../../shared/contracts/dto/agentReload'
import { createAppError } from '../../../../shared/errors/appError'
import { grantTargetRefusal } from '../../../../shared/errors/grantTargetRefusal'
import {
  findNodeForNodeControl,
  isSelfOrRecordedDescendant,
  type NodeControlAppStateStore,
} from '../../../../contexts/workspace/application'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import { WindowIntentRequests } from '../windowIntentRequests'
import { windowIntentCaller } from '../windowIntentCaller'
import type { ControlSurface } from '../controlSurface'
import { registerOperation } from '../registerOperation'
import type { ControlSurfaceContext } from '../types'
import { toNodeControlStateStore } from './nodeControlStateStore'
import { creationTreeBoundGrant, restartRefusalKind } from '../grantTargetGuard'

/** How long a connected window has to claim a request before it expires unexecuted. */
const CLAIM_WINDOW_MS = 3_000
/**
 * How long the claiming window has to report the reload's outcome, unless the caller says. Equal
 * to `opencove agent restart`'s default, which therefore sends no timeoutMs.
 */
const OUTCOME_WINDOW_MS = 30_000

async function assertGrantMayReload(
  ctx: ControlSurfaceContext,
  store: NodeControlAppStateStore,
  nodeId: string,
  includingSelf: boolean,
): Promise<void> {
  const auth = ctx.requestAuth
  if (auth?.kind !== 'session-grant') {
    return
  }
  const callerNodeId = auth.grant.nodeId
  if (callerNodeId === nodeId) {
    if (includingSelf) {
      return
    }
    // Not an authorization failure: the caller may reload itself once it says so explicitly.
    throw createAppError('common.invalid_input', {
      debugMessage:
        'This is your own agent; reloading it ends the turn that asked for it. Nothing was changed. Pass includingSelf (CLI: --including-self) to reload it anyway.',
      details: { reason: 'including_self_required', nodeId },
    })
  }
  if (!creationTreeBoundGrant(ctx)) {
    return
  }
  // Creation records decide, never canvas membership: lineage survives moves.
  if (
    !callerNodeId ||
    !(await isSelfOrRecordedDescendant(store.nodeLineage, callerNodeId, nodeId))
  ) {
    throw grantTargetRefusal(restartRefusalKind(ctx), 'agent.reload', { nodeId })
  }
}

/**
 * agent.reload does not reload anything itself: node relaunch and session binding are owned by
 * the window that shows the agent. The Worker broadcasts a request, grants it to exactly one
 * claiming window (WindowIntentRequests), and reports what that window says the reload did.
 */
export function registerAgentReloadHandlers(
  controlSurface: ControlSurface,
  deps: {
    getPersistenceStore: () => Promise<PersistenceStore>
    publishSyncEvent?: (payload: SyncEventPayload) => number
    /** How long a window has to claim a request; tests shorten it. */
    claimWindowMs?: number
  },
): void {
  const requests = new WindowIntentRequests()
  registerOperation(controlSurface, agentReloadOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (ctx, input): Promise<AgentReloadResult> => {
      const persistence = await deps.getPersistenceStore()
      const store = toNodeControlStateStore(persistence)
      const state = await store.readAppState()
      const found = state ? findNodeForNodeControl(state.workspaces, input.nodeId) : null
      if (!found) {
        throw createAppError('node.not_found')
      }
      if (found.node.kind !== 'agent') {
        throw createAppError('node.unsupported_operation', {
          debugMessage: 'Only agent windows can be restarted. Nothing was changed.',
          details: { reason: 'not_agent', nodeId: found.node.id, kind: found.node.kind },
        })
      }
      await assertGrantMayReload(ctx, store, found.node.id, input.includingSelf === true)
      const result = {
        nodeId: found.node.id,
        projectId: found.workspace.id,
        previousSessionId: found.node.sessionId ?? null,
      }
      const revision = await store.readAppStateRevision()
      // A restart already pending for this agent is joined: the window reloads it once.
      const request = requests.open(found.node.id, 'one', windowIntentCaller(ctx))
      try {
        ctx.assertActive?.()
      } catch (error) {
        request.expire()
        throw error
      }
      if (!request.joined) {
        let notified: number
        try {
          notified =
            deps.publishSyncEvent?.({
              type: 'agent.reload_requested',
              revision,
              requestId: request.requestId,
              projectId: result.projectId,
              nodeId: result.nodeId,
              createdAt: ctx.now().toISOString(),
            }) ?? 0
        } catch (error) {
          // A request that was never broadcast never settles: release it (and the caller's slot)
          // so the next restart of this agent is broadcast again instead of joining it.
          request.expire()
          throw error
        }
        request.notified(notified)
      }
      const report = await request.settle({
        claimWindowMs: deps.claimWindowMs ?? CLAIM_WINDOW_MS,
        outcomeWindowMs: input.timeoutMs ?? OUTCOME_WINDOW_MS,
      })
      const outcome = report.outcomes[0]
      return {
        ...result,
        requestId: request.requestId,
        accepted: report.claimed > 0,
        completed: outcome !== undefined,
        ok: outcome?.ok === true,
        ...(outcome && !outcome.ok ? { message: outcome.message } : {}),
      }
    },
  })
  registerOperation(controlSurface, agentReloadClaimOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (_ctx, input) => {
      if (input.decline === true) {
        requests.decline(input.requestId)
        return { granted: false as const }
      }
      return requests.claim(input.requestId)
    },
  })
  registerOperation(controlSurface, agentReloadCompleteOperation, {
    defaultErrorCode: 'common.unexpected',
    handle: async (_ctx, input) => ({
      recorded: requests.complete(
        input.requestId,
        input.claimId,
        input.ok ? { ok: true } : { ok: false, message: input.message ?? '' },
      ),
    }),
  })
}
