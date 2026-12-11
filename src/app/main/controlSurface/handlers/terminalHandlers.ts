import { assertNodeRuntimeBindingCurrent } from '../managedClaudeCompatibility'
import { registerOperation } from '../registerOperation'
import { terminalSendOperation } from '../../../../shared/contracts/controlSurface/operations/domains/terminal'
import { createAppError } from '../../../../shared/errors/appError'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import {
  findNodeForNodeControl,
  isSelfOrRecordedDescendant,
  type NodeControlTerminalRunObserver,
} from '../../../../contexts/workspace/application'
import { decideTerminalSend, type TerminalSendRefusal } from '../../../../contexts/terminal/domain'
import type { ControlSurface } from '../controlSurface'
import type { PtyStreamHub } from '../ptyStream/ptyStreamHub'

const MAX_REMEMBERED_COMMANDS = 512

type TerminalHub = Pick<
  PtyStreamHub,
  | 'observeSessionProcess'
  | 'isSessionActive'
  | 'observeAgentState'
  | 'listTerminalAgentActivityMetadata'
  | 'writeAutomation'
>

export type TerminalRunRegistry = {
  /** Remembers the command a terminal was created with, for this Worker's lifetime only. */
  noteCommand: (nodeId: string, sessionId: string, command: string) => void
  observe: NodeControlTerminalRunObserver
}

/**
 * Runtime half of a terminal's run record. The durable half (`exitCode`, `endedAt`) is written by
 * the session-exit recorder. The command is not durable: no node field holds it without a schema
 * change, and the renderer rewrites the terminal's free-form fields on every save.
 */
export function createTerminalRunRegistry(hub: Pick<TerminalHub, 'observeSessionProcess'>) {
  // Insertion-ordered: the oldest entry is the first key.
  const commands = new Map<string, { sessionId: string; command: string }>()
  return {
    noteCommand: (nodeId, sessionId, command) => {
      commands.delete(nodeId)
      commands.set(nodeId, { sessionId, command })
      while (commands.size > MAX_REMEMBERED_COMMANDS) {
        commands.delete(commands.keys().next().value as string)
      }
    },
    observe: (nodeId, sessionId) => {
      const process = hub.observeSessionProcess(sessionId)
      const remembered = commands.get(nodeId)
      return {
        session: process ?? { status: 'absent', exitCode: null },
        command: remembered?.sessionId === sessionId ? remembered.command : null,
      }
    },
  } satisfies TerminalRunRegistry
}

function hostsObservedAgent(hub: TerminalHub, sessionId: string): boolean {
  const run = hub.observeAgentState(sessionId)
  if (run && run.state !== 'exited') {
    return true
  }
  return hub
    .listTerminalAgentActivityMetadata()
    .entries.some(entry => entry.sessionId === sessionId)
}

const REFUSALS: Record<
  TerminalSendRefusal,
  { code: 'node.unsupported_operation' | 'common.forbidden' | 'session.not_found'; text: string }
> = {
  not_terminal: {
    code: 'node.unsupported_operation',
    text: 'This node is not a terminal; terminal send types into plain terminal windows only. To message an agent window, use opencove agent prompt --node <id> --text <message>.',
  },
  hosts_agent: {
    code: 'node.unsupported_operation',
    text: 'This terminal is running an agent, and only the user types into an agent in OpenCove. Send it a message with opencove agent prompt --node <id> --text <message>.',
  },
  not_running: {
    code: 'session.not_found',
    text: 'This terminal has no running session, so there is nothing to type into. Inspect it with opencove terminal get --node <id>.',
  },
  not_created_by_caller: {
    code: 'common.forbidden',
    text: 'You can type only into terminals that you or agents you started created. Ask the user to type into this terminal in OpenCove.',
  },
}

function refuse(reason: TerminalSendRefusal): never {
  const refusal = REFUSALS[reason]
  throw createAppError(refusal.code, {
    debugMessage: refusal.text,
    // `operation_denied` lets clients show the message of an authority refusal as written.
    details: {
      reason: refusal.code === 'common.forbidden' ? 'operation_denied' : reason,
      refusal: reason,
      message: refusal.text,
    },
  })
}

export function registerTerminalHandlers(
  control: ControlSurface,
  deps: { getPersistenceStore(): Promise<PersistenceStore>; ptyStreamHub: TerminalHub },
): void {
  const hub = deps.ptyStreamHub
  const boundSession = async (store: PersistenceStore, nodeId: string) => {
    const state = normalizePersistedAppState(await store.readAppState())
    return state ? (findNodeForNodeControl(state.workspaces, nodeId)?.node ?? null) : null
  }
  registerOperation(control, terminalSendOperation, {
    defaultErrorCode: 'terminal.write_failed',
    async handle(ctx, input) {
      const store = await deps.getPersistenceStore()
      const node = await boundSession(store, input.nodeId)
      if (!node) {
        throw createAppError('node.not_found')
      }
      const sessionId = node.sessionId ?? ''
      const grant = ctx.requestAuth?.kind === 'session-grant' ? ctx.requestAuth.grant : null
      const callerNodeId = grant?.nodeId ?? null
      // Creation records decide, never canvas membership: lineage survives moves.
      const createdByCaller = async (): Promise<boolean> => {
        if (!grant || !callerNodeId || callerNodeId === node.id || node.kind !== 'terminal') {
          return false
        }
        return isSelfOrRecordedDescendant(store.nodeLineage, callerNodeId, node.id)
      }
      const createdTarget = await createdByCaller()
      const decision = decideTerminalSend({
        nodeKind: node.kind,
        sessionRunning: sessionId !== '' && hub.isSessionActive(sessionId),
        hostsAgent: sessionId !== '' && hostsObservedAgent(hub, sessionId),
        caller: grant
          ? { kind: 'session-grant', nodeId: callerNodeId, createdTarget }
          : { kind: 'bearer' },
        targetIsCaller: callerNodeId === node.id,
      })
      if (!decision.ok) {
        refuse(decision.reason)
      }
      const assertSameBinding = async () => {
        const current = await boundSession(store, input.nodeId)
        if (current?.sessionId !== sessionId) {
          throw createAppError('session.not_found', {
            debugMessage: 'The terminal session changed before input; read it again.',
          })
        }
        if (hostsObservedAgent(hub, sessionId)) {
          refuse('hosts_agent')
        }
      }
      await hub.writeAutomation({
        sessionId,
        data: input.data,
        assertActive: () => {
          ctx.assertActive?.()
          assertNodeRuntimeBindingCurrent(store, input.nodeId, sessionId)
        },
        validateBinding: assertSameBinding,
      })
      return { nodeId: node.id, sessionId, accepted: true }
    },
  })
}
