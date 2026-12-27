import {
  normalizeAgentControlLevel,
  normalizeAgentWorkerAccess,
  type AgentControlLevel,
} from '../../../../contexts/settings/domain'
import type { PersistedWorkspaceNodeKind } from '../../../../shared/contracts/persistedAppState'
import type { AgentRunState } from '../../../../shared/contracts/dto/agentRunState'
import { normalizePersistedAppState } from '../../../../platform/persistence/sqlite/normalize'
import type { SessionGrant } from './sessionGrantRegistry'
import { operationClass } from './operationClasses'
import { grantWriteTargets } from './sessionGrantTargets'
import { sessionAgentHosting } from '../sessionAgentHosting'

/** The level a grant caller has for this request, and the saved setting it was derived from. */
export interface GrantControl {
  readonly level: AgentControlLevel
  /** The person's saved setting; null when it could not be read. */
  readonly setting: AgentControlLevel | null
  /**
   * The person's saved choice to let Operator agents manage the Worker itself; absent, or
   * unreadable settings, means no. It widens nothing below the Operator level.
   */
  readonly workerAccess?: boolean
  /** Whether the grant's session hosts an agent (the Operator level can reach only those). */
  readonly hostsAgent?: boolean
  /**
   * The person's shell: a plain terminal window with no live agent in it that no session started
   * (no creation record), on a local, node-bound grant. Below the Operator level the creation-tree
   * rule for ending and restarting sessions binds every grant except this one; absent means bound.
   */
  readonly personShell?: boolean
}

/**
 * Whether a grant may reach the Worker's own runtime: the Operator level, with the person's
 * setting on. The HTTP transport and the handlers ask this themselves, next to the policy table.
 */
export function grantManagesWorker(control: GrantControl | undefined): boolean {
  return control?.level === 'operator' && control.workerAccess === true
}

/** What the Worker observes about the grant's session at request time. */
export interface GrantRuntimeFacts {
  /** Kind of the grant's canvas node in the Worker's records, or null when absent. */
  readonly nodeKind: string | null
  /** Run state of an agent the Worker observes in the grant's session, or null when none. */
  readonly agentState: AgentRunState | null
  /** Whether the session has an agent activity entry; absent or undefined when not observable. */
  readonly agentActivity?: boolean | undefined
  /** True only when the Worker read the creation records and the grant's node has none. */
  readonly lineageRoot?: boolean
}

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

/** Which canvas nodes are a shell a person can type into. */
const SHELL_KIND: Record<PersistedWorkspaceNodeKind, boolean> = {
  terminal: true,
  agent: false,
  task: false,
  note: false,
  role: false,
  image: false,
  document: false,
  folder: false,
  website: false,
  plugin: false,
}

function isShellKind(nodeKind: string | null): boolean {
  return (
    nodeKind !== null &&
    Object.hasOwn(SHELL_KIND, nodeKind) &&
    SHELL_KIND[nodeKind as PersistedWorkspaceNodeKind]
  )
}

/** Whether the grant's node hosts an agent: 'none' only when positively known. */
function agentHosting(facts: GrantRuntimeFacts): 'agent' | 'none' | 'unknown' {
  const hosting =
    facts.nodeKind !== null && Object.hasOwn(AGENT_HOSTING, facts.nodeKind)
      ? AGENT_HOSTING[facts.nodeKind as PersistedWorkspaceNodeKind]
      : 'never'
  if (hosting !== 'when_observed') {
    return hosting === 'always' ? 'agent' : 'none'
  }
  return sessionAgentHosting({ agentState: facts.agentState, activity: facts.agentActivity })
}

function hostsAgent(facts: GrantRuntimeFacts): boolean {
  return agentHosting(facts) === 'agent'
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
  const saved =
    settings !== null && typeof settings === 'object' && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : null
  const setting = saved ? normalizeAgentControlLevel(saved) : null
  const local = !grant.delegated && grant.nodeId !== null
  const agent = hostsAgent(facts)
  return {
    level: local && agent && setting === 'operator' ? 'operator' : 'collaborator',
    setting,
    workerAccess: saved !== null && normalizeAgentWorkerAccess(saved),
    hostsAgent: agent,
    personShell: isPersonShell(grant, facts),
  }
}

/**
 * The person's shell keeps the ability to end and restart sessions in its own project that every
 * grant had before the creation-tree rule. It is not raised to the Operator level: `configure`
 * and `human` operations stay with the person in the app or their own CLI. Fails
 * closed: an unread or unreadable creation record, a delegated or standalone grant, an agent in
 * the terminal (or any doubt about one: an `unknown` run state, an unread activity list), or any
 * other node kind is not the person's shell.
 */
export function isPersonShell(grant: GrantScope, facts: GrantRuntimeFacts): boolean {
  return (
    !grant.delegated &&
    grant.nodeId !== null &&
    isShellKind(facts.nodeKind) &&
    agentHosting(facts) === 'none' &&
    facts.lineageRoot === true
  )
}

export interface GrantControlReaders {
  readAppState(): Promise<unknown>
  readAgentState(sessionId: string): AgentRunState | null
  /**
   * Whether the session has an agent activity entry; undefined (or an absent reader) means the
   * Worker cannot observe it: unknown, never "no agent".
   */
  readAgentActivity?(sessionId: string): boolean | undefined
  /** True when the node has no creation record; absent or throwing counts as having one. */
  readLineageRoot?(nodeId: string): Promise<boolean>
}

async function readLineageRoot(
  readers: GrantControlReaders,
  nodeId: string | null,
  nodeKind: string | null,
): Promise<boolean> {
  if (nodeId === null || !isShellKind(nodeKind) || !readers.readLineageRoot) {
    return false
  }
  try {
    return (await readers.readLineageRoot(nodeId)) === true
  } catch {
    return false
  }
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
    const nodeKind = node?.kind ?? null
    // A Worker that never saved settings is a new install; the normalizer decides its default.
    return resolveGrantControlLevel(grant, state ? state.settings : {}, {
      nodeKind,
      agentState: readers.readAgentState(grant.sessionId),
      ...(readers.readAgentActivity
        ? { agentActivity: readers.readAgentActivity(grant.sessionId) }
        : {}),
      lineageRoot: await readLineageRoot(readers, grant.nodeId, nodeKind),
    })
  } catch {
    // Fails closed for wording too: a caller whose facts are unreadable is not offered Operator.
    return { level: 'collaborator', setting: null, hostsAgent: false }
  }
}

const LEVEL_AWARE_OPERATIONS: ReadonlySet<string> = new Set([
  'system.whoami',
  'system.operations',
  'system.operation.describe',
  // Private settings values are shown to an operator-level agent only.
  'settings.list',
  'settings.get',
  // Its handler lets an operator-level agent, or the person's shell, reload agents outside its
  // own creation tree.
  'agent.reload',
])
/**
 * Only these requests read the level; every other decision is the same at both levels. A handler
 * that reads `requestAuth.control` must have its operation here, or it decides as a collaborator.
 * Every canvas, runtime and coordinate write reads it too: at the Collaborator level its targets
 * must be in the grant's own project and it ends only sessions the caller's tree started
 * (`grantTargetGuard.ts`, `node.delete`, `space.archive`).
 */
export function grantControlMatters(operationId: string): boolean {
  const requestClass = operationClass(operationId)
  return (
    requestClass === 'configure' ||
    requestClass === 'human' ||
    LEVEL_AWARE_OPERATIONS.has(operationId) ||
    grantWriteTargets(operationId) !== null
  )
}
