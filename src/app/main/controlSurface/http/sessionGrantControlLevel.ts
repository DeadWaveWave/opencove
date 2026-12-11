import {
  normalizeAgentControlLevel,
  type AgentControlLevel,
} from '../../../../contexts/settings/domain'
import type { PersistedWorkspaceNodeKind } from '../../../../shared/contracts/persistedAppState'
import type { AgentRunState } from '../../../../shared/contracts/dto/agentRunState'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { SessionGrant } from './sessionGrantRegistry'
import { operationClass } from './operationClasses'

/** The level a grant caller has for this request, and the saved setting it was derived from. */
export interface GrantControl {
  readonly level: AgentControlLevel
  /** The person's saved setting; null when it could not be read. */
  readonly setting: AgentControlLevel | null
}

/** What the Worker observes about the grant's session at request time. */
export interface GrantRuntimeFacts {
  /** Kind of the grant's canvas node in the Worker's records, or null when absent. */
  readonly nodeKind: string | null
  /** Run state of an agent the Worker observes in the grant's session, or null when none. */
  readonly agentState: AgentRunState | null
}

const LIVE_AGENT_STATES: ReadonlySet<AgentRunState> = new Set(['working', 'waiting', 'idle'])

/** Which canvas nodes host an agent: an agent window always, a terminal only while observed. */
const AGENT_HOSTING: Record<PersistedWorkspaceNodeKind, 'always' | 'when_observed' | 'never'> = {
  agent: 'always',
  terminal: 'when_observed',
  task: 'never',
  note: 'never',
  role: 'never',
  image: 'never',
  document: 'never',
  folder: 'never',
  website: 'never',
  plugin: 'never',
}

function hostsAgent(facts: GrantRuntimeFacts): boolean {
  const hosting =
    facts.nodeKind !== null && Object.hasOwn(AGENT_HOSTING, facts.nodeKind)
      ? AGENT_HOSTING[facts.nodeKind as PersistedWorkspaceNodeKind]
      : 'never'
  return (
    hosting === 'always' ||
    (hosting === 'when_observed' &&
      facts.agentState !== null &&
      LIVE_AGENT_STATES.has(facts.agentState))
  )
}

type GrantScope = Pick<SessionGrant, 'delegated' | 'nodeId'>

/**
 * The level applies only to a session that hosts an agent on the canvas this Worker owns: an
 * agent node, or a terminal node with a live observed agent (the shell or a script a person runs
 * in a plain terminal does not inherit it). Delegated grants, standalone sessions and anything
 * unreadable stay at collaborator. Called on every request, so lowering the level, or the agent
 * exiting, takes effect on the next call.
 */
export function resolveGrantControlLevel(
  grant: GrantScope,
  settings: unknown,
  facts: GrantRuntimeFacts,
): GrantControl {
  const setting =
    settings !== null && typeof settings === 'object' && !Array.isArray(settings)
      ? normalizeAgentControlLevel(settings as Record<string, unknown>)
      : null
  const eligible = !grant.delegated && grant.nodeId !== null && hostsAgent(facts)
  return { level: eligible && setting === 'operator' ? 'operator' : 'collaborator', setting }
}

export interface GrantControlReaders {
  readAppState(): Promise<unknown>
  readAgentState(sessionId: string): AgentRunState | null
}

/** Reads the current setting and runtime facts; any failure resolves to collaborator. */
export async function readGrantControl(
  grant: Pick<SessionGrant, 'delegated' | 'nodeId' | 'projectId' | 'sessionId'>,
  readers: GrantControlReaders,
): Promise<GrantControl> {
  try {
    const state = normalizePersistedAppState(await readers.readAppState())
    const node =
      grant.nodeId === null
        ? undefined
        : state?.workspaces
            .find(workspace => workspace.id === grant.projectId)
            ?.nodes.find(candidate => candidate.id === grant.nodeId)
    // A Worker that never saved settings is a new install; the normalizer decides its default.
    return resolveGrantControlLevel(grant, state ? state.settings : {}, {
      nodeKind: node?.kind ?? null,
      agentState: readers.readAgentState(grant.sessionId),
    })
  } catch {
    return { level: 'collaborator', setting: null }
  }
}

const LEVEL_AWARE_OPERATIONS: ReadonlySet<string> = new Set([
  'system.whoami',
  'system.operations',
  'system.operation.describe',
  // Private settings values are shown to an operator-level agent only.
  'settings.list',
  'settings.get',
  // Its handler lets an operator-level agent reload agents outside its own creation tree.
  'agent.reload',
])
/**
 * Only these requests read the level; every other decision is the same at both levels. A handler
 * that reads `requestAuth.control` must have its operation here, or it decides as a collaborator.
 */
export function grantControlMatters(operationId: string): boolean {
  return operationClass(operationId) === 'configure' || LEVEL_AWARE_OPERATIONS.has(operationId)
}
