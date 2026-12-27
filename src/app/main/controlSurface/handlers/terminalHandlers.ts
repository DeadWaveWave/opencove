import { assertNodeRuntimeBindingCurrent } from '../managedClaudeCompatibility'
import { registerOperation } from '../registerOperation'
import { terminalSendOperation } from '../../../../shared/contracts/controlSurface/operations/domains/terminal'
import { createAppError } from '../../../../shared/errors/appError'
import { grantTargetRefusal } from '../../../../shared/errors/grantTargetRefusal'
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
import {
  observeSessionAgent,
  sessionAgentHosting,
  type TerminalAgentLiveness,
} from '../sessionAgentHosting'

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
  noteCommand: (nodeId: string, sessionId: string, command: string, shell?: string | null) => void
  observe: NodeControlTerminalRunObserver
}

/**
 * Runtime half of a terminal's run record. The durable half (`exitCode`, `endedAt`) is written by
 * the session-exit recorder. The command is not durable: no node field holds it without a schema
 * change, and the renderer rewrites the terminal's free-form fields on every save.
 */
export function createTerminalRunRegistry(hub: Pick<TerminalHub, 'observeSessionProcess'>) {
  // Insertion-ordered: the oldest entry is the first key.
  const commands = new Map<string, { sessionId: string; command: string; shell: string | null }>()
  return {
    noteCommand: (nodeId, sessionId, command, shell = null) => {
      commands.delete(nodeId)
      commands.set(nodeId, { sessionId, command, shell })
      while (commands.size > MAX_REMEMBERED_COMMANDS) {
        commands.delete(commands.keys().next().value as string)
      }
    },
    observe: (nodeId, sessionId) => {
      const process = hub.observeSessionProcess(sessionId)
      const remembered = commands.get(nodeId)
      const current = remembered?.sessionId === sessionId ? remembered : null
      return {
        session: process ?? { status: 'absent', exitCode: null },
        command: current?.command ?? null,
        shell: current?.shell ?? null,
      }
    },
  } satisfies TerminalRunRegistry
}

function hostsObservedAgent(
  hub: TerminalHub,
  sessionId: string,
  liveness: TerminalAgentLiveness | undefined,
): boolean {
  return sessionAgentHosting(observeSessionAgent(hub, sessionId, liveness)) === 'agent'
}

const REFUSALS: Record<
  Exclude<TerminalSendRefusal, 'not_created_by_caller'>,
  { code: 'node.unsupported_operation' | 'session.not_found'; text: string }
> = {
  not_terminal: {
    code: 'node.unsupported_operation',
    text: 'This node is not a terminal; terminal send types into plain terminal windows only. To message an agent window, use opencove agent prompt --node <id> --text <message>.',
  },
  hosts_agent: {
    code: 'node.unsupported_operation',
    text: 'This terminal is running an agent; terminal send types into plain terminals only. Send it a message with opencove agent prompt --node <id> --text <message>.',
  },
  not_running: {
    code: 'session.not_found',
    text: 'This terminal has no running session, so there is nothing to type into. Inspect it with opencove terminal get --node <id>.',
  },
}

function refuse(reason: TerminalSendRefusal, callerHostsAgent?: boolean): never {
  if (reason === 'not_created_by_caller') {
    // Whose terminal it is: the shared target-refusal family (a fact as hint, no alternative).
    // Only a caller known to host an agent hears about the Operator level.
    throw grantTargetRefusal(
      callerHostsAgent === true ? 'type_terminal' : 'type_terminal_not_started',
      'terminal.send',
      { refusal: reason },
    )
  }
  const refusal = REFUSALS[reason]
  throw createAppError(refusal.code, {
    debugMessage: refusal.text,
    details: { reason, refusal: reason, message: refusal.text },
  })
}

export function registerTerminalHandlers(
  control: ControlSurface,
  deps: {
    getPersistenceStore(): Promise<PersistenceStore>
    ptyStreamHub: TerminalHub
    terminalAgentLiveness?: TerminalAgentLiveness
  },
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
      // At the Operator level a grant types into any plain terminal, as a person's CLI does.
      const operator =
        ctx.requestAuth?.kind === 'session-grant' && ctx.requestAuth.control?.level === 'operator'
      const createdTarget = operator || (await createdByCaller())
      const decision = decideTerminalSend({
        nodeKind: node.kind,
        sessionRunning: sessionId !== '' && hub.isSessionActive(sessionId),
        hostsAgent:
          sessionId !== '' && hostsObservedAgent(hub, sessionId, deps.terminalAgentLiveness),
        caller: grant
          ? { kind: 'session-grant', nodeId: callerNodeId, createdTarget }
          : { kind: 'bearer' },
        targetIsCaller: callerNodeId === node.id,
      })
      if (!decision.ok) {
        refuse(
          decision.reason,
          ctx.requestAuth?.kind === 'session-grant'
            ? ctx.requestAuth.control?.hostsAgent
            : undefined,
        )
      }
      const assertSameBinding = async () => {
        const current = await boundSession(store, input.nodeId)
        if (current?.sessionId !== sessionId) {
          throw createAppError('session.not_found', {
            debugMessage: 'The terminal session changed before input; read it again.',
          })
        }
        if (hostsObservedAgent(hub, sessionId, deps.terminalAgentLiveness)) {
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
