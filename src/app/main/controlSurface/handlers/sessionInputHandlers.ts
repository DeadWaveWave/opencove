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
import {
  assertFoundNodeMatches,
  findNodeForNodeControl,
  type NodeControlTerminalRunObserver,
} from '../../../../contexts/workspace/application'
import type { ControlSurface } from '../controlSurface'
import { assertNotCallerUnlessIncluded, stopSessionProcess, unconfirmedStop } from './sessionStop'
import type { MultiEndpointPtyRuntime } from '../ptyStream/multiEndpointPtyRuntime'
import type { PtyStreamHub } from '../ptyStream/ptyStreamHub'

/** Exact durable node -> current PTY binding, rechecked after queued readiness work. */
export function registerSessionInputHandlers(
  control: ControlSurface,
  deps: {
    getPersistenceStore(): Promise<PersistenceStore>
    ptyStreamHub: PtyStreamHub
    ptyRuntime: Pick<MultiEndpointPtyRuntime, 'kill'>
    terminalRuns?: { observe: NodeControlTerminalRunObserver }
  },
) {
  async function binding(nodeId: string, store: PersistenceStore) {
    const state = normalizePersistedAppState(await store.readAppState())
    const found = state ? findNodeForNodeControl(state.workspaces, nodeId) : null
    const node = found?.node
    if (!found || !node || !['agent', 'terminal'].includes(node.kind) || !node.sessionId) {
      throw createAppError('session.not_found')
    }
    return {
      sessionId: node.sessionId,
      // The node as the Worker reads it now, for what the caller selected it by.
      assertMatches: (expected: Parameters<typeof assertFoundNodeMatches>[1]) =>
        assertFoundNodeMatches(found, expected, deps.terminalRuns?.observe),
    }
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
      // The same snapshot as the binding: still the kind, Space, state and title the caller
      // selected it by, or nothing is stopped (the process does not come back).
      bound.assertMatches(input)
      // No await between the final binding check and the local runtime side effect.
      ctx.assertActive?.()
      assertManagedClaudeStopAllowed(ctx, store, input.sessionId, input.nodeId)
      if (input.dryRun) {
        // Every refusal of the stop was reached above and by the grant guards before this handler.
        return {
          nodeId: input.nodeId,
          sessionId: input.sessionId,
          requested: false,
          stopped: false,
          dryRun: true,
        }
      }
      const session = await stopSessionProcess(deps, input.sessionId)
      return {
        nodeId: input.nodeId,
        sessionId: input.sessionId,
        requested: true,
        stopped: session === 'stopped',
        ...(session === 'stopped' ? {} : unconfirmedStop(session)),
      }
    },
    defaultErrorCode: 'terminal.kill_failed',
  })
  const sessionChanged = () =>
    createAppError('common.invalid_input', {
      debugMessage: 'Node session changed before input; read it again.',
    })
  registerOperation(control, sessionWriteNodeOperation, {
    async handle(ctx, input) {
      const sessionId = input.sessionId
      const store = await deps.getPersistenceStore()
      if ((await binding(input.nodeId, store)).sessionId !== sessionId) {
        throw sessionChanged()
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
            throw sessionChanged()
          }
        },
      })
      return { nodeId: input.nodeId, sessionId, accepted: true }
    },
    defaultErrorCode: 'terminal.write_failed',
  })
}
