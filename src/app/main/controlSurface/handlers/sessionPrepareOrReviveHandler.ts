import { registerOperation } from '../registerOperation'
import { guardUnmanagedLaunchContext } from '../managedClaudeCompatibility'
import { assertManagedClaudeLaunchCurrent } from '../managedClaudeLaunchRuntime'
import { sessionPrepareOrReviveOperation } from '@shared/contracts/controlSurface/operations/domains/session'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import type {
  PrepareOrReviveSessionResult,
  PreparedRuntimeNodeResult,
} from '../../../../shared/contracts/dto'
import { createAppError } from '../../../../shared/errors/appError'
import type { ControlSurface } from '../controlSurface'
import type { PtyStreamHub } from '../ptyStream/ptyStreamHub'
import { isResumeSessionBindingVerified } from '../../../../contexts/agent/domain'
import { normalizeAgentSettings } from '../../../../contexts/settings/domain/agentSettings'
import { normalizeOptionalString } from './sessionLaunchPayloadSupport'
import {
  normalizePersistedAppState,
  normalizePersistedAgent,
  resolveNodeProfileId,
  resolvePreparedScrollback,
  resolveNodeRuntimeKind,
  resolveOwningSpace,
  toPreparedNodeResult,
  type NormalizedPersistedNode,
} from './sessionPrepareOrReviveShared'
import { resolveNodeInitialPtyGeometry } from './sessionPrepareOrReviveGeometry'
import { prepareAgentNode, prepareTerminalNode } from './sessionPrepareOrRevivePreparation'
import type { TerminalRecoverySpawnAdmission } from '../../../../contexts/terminal/application/TerminalRuntimeAvailability'
import { mapWithConcurrency } from '../../../../shared/utils/mapWithConcurrency'

const PREPARE_OR_REVIVE_CONCURRENCY = 4

/** What an agent window works on; null for a terminal, which has no agent. */
function conversationOf(value: unknown): string | null {
  const agent = normalizePersistedAgent(value)
  return (
    agent &&
    JSON.stringify([
      agent.provider,
      agent.prompt,
      isResumeSessionBindingVerified(agent) ? agent.resumeSessionId : null,
    ])
  )
}

export function registerSessionPrepareOrReviveHandler(
  controlSurface: ControlSurface,
  deps: {
    getPersistenceStore: () => Promise<PersistenceStore>
    ptyStreamHub: PtyStreamHub
    ptyRuntime: Pick<
      import('./sessionPtyRuntime').ControlSurfacePtyRuntime,
      'waitForShellReady' | 'write' | 'onData' | 'onExit' | 'onMetadata' | 'kill'
    >
    restoreTerminalSession?: (input: {
      nodeId: string
      sessionId: string
      /** Size to register when neither a remote snapshot nor a checkpoint has one (#905). */
      fallbackGeometry: { cols: number; rows: number }
    }) => Promise<boolean>
    terminalRecoverySpawnAdmission: TerminalRecoverySpawnAdmission
  },
): void {
  const keyOf = (workspaceId: string, nodeId: string): string =>
    JSON.stringify([workspaceId, nodeId])
  const inFlightNodes = new Map<
    string,
    { operation: Promise<PreparedRuntimeNodeResult | null>; attempt: unknown }
  >()
  const prepareOnce = (
    workspaceId: string,
    nodeId: string,
    prepare: () => Promise<PreparedRuntimeNodeResult | null>,
    attempt: unknown,
  ): Promise<PreparedRuntimeNodeResult | null> => {
    const key = keyOf(workspaceId, nodeId)
    const existing = inFlightNodes.get(key)
    if (existing && existing.attempt === attempt) {
      return existing.operation
    }
    const operation = prepare().finally(() => {
      if (inFlightNodes.get(key)?.operation === operation) {
        inFlightNodes.delete(key)
      }
    })
    inFlightNodes.set(key, { operation, attempt })
    return operation
  }
  // Every window that opens a project prepares its nodes, and the client that got the result stores its
  // session. Until then, or when that answer is lost, the document names the session from before
  // (`storedSessionId`): the last start is the one that counts, not a second one. A start that another
  // Worker did not answer is not sent again either: only a person asks for it again (`startAgain`).
  // Kept in memory, so after a restart of this Worker the node starts again.
  const lastStarts = new Map<
    string,
    {
      result: PreparedRuntimeNodeResult
      storedSessionId: string | null
      storedConversation: string | null
    }
  >()
  const readLastStart = (
    key: string,
    node: NormalizedPersistedNode,
    storedSessionId: string | null,
  ): PreparedRuntimeNodeResult | null => {
    const last = lastStarts.get(key)
    if (!last) {
      return null
    }
    if (storedSessionId) {
      return storedSessionId === last.storedSessionId ? last.result : null
    }
    // The document names no session, so its agent says whether the window had another life since. The
    // client stores the agent of the result.
    const conversation = conversationOf(node.agent)
    return conversation === last.storedConversation ||
      conversation === conversationOf(last.result.agent)
      ? last.result
      : null
  }
  const startUnlessUnconfirmed = async (
    key: string,
    input: { store: PersistenceStore; node: NormalizedPersistedNode },
    storedSessionId: string | null,
    startAgain: boolean,
    start: () => Promise<PreparedRuntimeNodeResult | null>,
  ): Promise<PreparedRuntimeNodeResult | null> => {
    const last = readLastStart(key, input.node, storedSessionId)
    if (last?.recoveryIssue === 'session_unconfirmed' && !startAgain) {
      // The start is as it was; the window may have been renamed or resized since.
      const { title, terminalGeometry } = input.node
      const scrollback = await resolvePreparedScrollback(input)
      return { ...last, title, terminalGeometry, scrollback }
    }
    lastStarts.delete(key)
    const result = await start()
    if (result?.sessionId || result?.recoveryIssue === 'session_unconfirmed') {
      // The text of a terminal can be long, and the store has it.
      lastStarts.set(key, {
        result: { ...result, scrollback: null },
        storedSessionId,
        storedConversation: conversationOf(input.node.agent),
      })
    }
    return result
  }
  registerOperation(controlSurface, sessionPrepareOrReviveOperation, {
    handle: async (ctx, payload): Promise<PrepareOrReviveSessionResult> =>
      await deps.terminalRecoverySpawnAdmission.reconcileWorkspace(
        payload.workspaceId,
        async recoveryScope => {
          const recoveryContext = { ...ctx, terminalRecoverySpawnScope: recoveryScope }
          const store = await deps.getPersistenceStore()
          const normalized = normalizePersistedAppState(await store.readAppState())
          const workspace =
            normalized?.workspaces.find(item => item.id === payload.workspaceId) ?? null
          if (!workspace) {
            throw createAppError('common.invalid_input', {
              debugMessage: `session.prepareOrRevive unknown workspaceId: ${payload.workspaceId}`,
            })
          }

          const nodeIdFilter =
            Array.isArray(payload.nodeIds) && payload.nodeIds.length > 0
              ? new Set(payload.nodeIds)
              : null
          const settings = normalizeAgentSettings(normalized?.settings)
          const runtimeNodes = workspace.nodes.filter(node => {
            if (node.kind !== 'terminal' && node.kind !== 'agent') {
              return false
            }

            return !nodeIdFilter || nodeIdFilter.has(node.id)
          })

          const preparedNodes = await mapWithConcurrency(
            runtimeNodes,
            PREPARE_OR_REVIVE_CONCURRENCY,
            node =>
              prepareOnce(
                workspace.id,
                node.id,
                async (): Promise<PreparedRuntimeNodeResult | null> => {
                  await ctx.managedClaudePreparation?.awaitPending(node.id)
                  ctx.assertActive?.()
                  const observed = store.observeManagedClaudeNode?.(node.id)
                  if (observed?.retired) {
                    return null
                  }
                  const existingSessionId = normalizeOptionalString(
                    observed?.binding ? observed.nodeRuntimeSessionId : node.sessionId,
                  )
                  const startKey = keyOf(workspace.id, node.id)
                  // A binding names its session itself, whatever the document says.
                  const last = observed?.binding
                    ? null
                    : readLastStart(startKey, node, existingSessionId)
                  if (last?.sessionId && deps.ptyStreamHub.isSessionActive(last.sessionId)) {
                    return {
                      ...last,
                      title: node.title,
                      scrollback: await resolvePreparedScrollback({ store, node }),
                      recoveryState: 'live',
                      isLiveSessionReattach: true,
                    }
                  }
                  if (
                    existingSessionId &&
                    node.kind === 'terminal' &&
                    !deps.ptyStreamHub.isSessionActive(existingSessionId) &&
                    deps.restoreTerminalSession
                  ) {
                    await deps.restoreTerminalSession({
                      nodeId: node.id,
                      sessionId: existingSessionId,
                      fallbackGeometry: resolveNodeInitialPtyGeometry(node, settings),
                    })
                  }
                  if (existingSessionId && deps.ptyStreamHub.isSessionActive(existingSessionId)) {
                    const scrollback =
                      node.kind === 'agent'
                        ? null
                        : await resolvePreparedScrollback({
                            store,
                            node,
                          })
                    const final = store.observeManagedClaudeNode?.(node.id)
                    if (
                      final?.retired ||
                      (final?.binding && final.nodeRuntimeSessionId !== existingSessionId)
                    ) {
                      return null
                    }
                    const binding = final?.binding
                    return toPreparedNodeResult(node, {
                      ...(binding ? { managedClaudeBinding: binding } : {}),
                      recoveryState: 'live',
                      sessionId: existingSessionId,
                      isLiveSessionReattach: true,
                      profileId: resolveNodeProfileId(node),
                      runtimeKind: resolveNodeRuntimeKind(node),
                      status: node.status,
                      startedAt: node.startedAt,
                      endedAt: node.endedAt,
                      exitCode: node.exitCode,
                      lastError: node.lastError,
                      scrollback,
                      executionDirectory: normalizeOptionalString(node.executionDirectory),
                      expectedDirectory: normalizeOptionalString(node.expectedDirectory),
                      agent: binding
                        ? { ...normalizePersistedAgent(node.agent)!, ...binding.tuple }
                        : normalizePersistedAgent(node.agent),
                    })
                  }

                  return await startUnlessUnconfirmed(
                    startKey,
                    { store, node },
                    existingSessionId,
                    payload.startAgain === true,
                    async () => {
                      const space = resolveOwningSpace(workspace, node.id)

                      if (node.kind === 'agent') {
                        const agent = normalizePersistedAgent(node.agent)
                        if (!agent) {
                          return null
                        }

                        const attempt =
                          ctx.managedClaudePreparation?.attempts.get(node.id) ??
                          (observed?.binding
                            ? await ctx.managedClaudePreparation?.reserve(node.id)
                            : undefined)
                        const preparationContext = attempt
                          ? {
                              ...recoveryContext,
                              assertActive: () => {
                                recoveryContext.assertActive?.()
                                assertManagedClaudeLaunchCurrent()
                              },
                            }
                          : guardUnmanagedLaunchContext(recoveryContext, store, node.id)
                        const prepare = async () =>
                          await prepareAgentNode({
                            controlSurface,
                            ctx: preparationContext,
                            store,
                            workspace,
                            node,
                            space,
                            agent,
                            settings,
                            ptyRuntime: deps.ptyRuntime,
                          })
                        return attempt
                          ? ctx.managedClaudePreparation!.run(attempt, prepare)
                          : prepare()
                      }

                      return await prepareTerminalNode({
                        controlSurface,
                        ctx: recoveryContext,
                        ptyRuntime: deps.ptyRuntime,
                        store,
                        workspace,
                        node,
                        space,
                        settings,
                      })
                    },
                  )
                },
                ctx.managedClaudePreparation?.attempts.get(node.id),
              ),
          )
          const nodes = preparedNodes.filter(
            (node): node is PreparedRuntimeNodeResult => node !== null,
          )

          return {
            workspaceId: workspace.id,
            nodes,
          }
        },
      ),
    defaultErrorCode: 'common.unexpected',
  })
}
