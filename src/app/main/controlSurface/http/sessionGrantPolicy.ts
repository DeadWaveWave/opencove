import { checkTaskCallerIdentity } from './sessionGrantTaskPolicy'
import { checkSessionGrantPrompt } from './sessionGrantPromptPolicy'
import type { AgentControlLevel } from '../../../../contexts/settings/domain'
import {
  checkSessionGrantLaunch,
  SESSION_GRANT_CONTROL_LEVEL_PATH,
  SESSION_GRANT_FULL_ACCESS_PATH,
  SESSION_GRANT_LAUNCH_REJECTED_FIELDS,
} from './sessionGrantLaunchPolicy'
import { OPERATION_CLASSES, type OperationClass, type OperationId } from './operationClasses'
import type { SessionGrant } from './sessionGrantRegistry'
import { checkPluginSetEnabled } from './sessionGrantPluginPolicy'
export type { OperationId } from './operationClasses'
export type GrantCheckDeps = {
  readonly grant: SessionGrant
  readonly wirePayload: unknown
  readonly operationId: string
}
/** Who can make the call instead, when a grant cannot: an Operator-level agent, a person, or nobody. */
export type GrantDenialRequirement = 'operator_level' | 'person' | 'opencove'
type ConstrainedRule = {
  access: 'constrained'
  reason: string
  rejectedFields: Readonly<Record<string, string>>
  check: (payload: unknown, deps: GrantCheckDeps) => void
}
export type GrantRule =
  | { access: 'allow' }
  | { access: 'deny'; reason: string; requires?: GrantDenialRequirement }
  | ConstrainedRule

export const SESSION_GRANT_POLICY_VERSION = 's2-v1'
const allow = { access: 'allow' } as const
const launch = {
  access: 'constrained',
  reason:
    'runtime creation requires admitted local node.create; agent terminals inherit saved settings unless agentFullAccess explicitly chooses permissions for that agent; prompts must describe a task and cannot run provider commands',
  rejectedFields: SESSION_GRANT_LAUNCH_REJECTED_FIELDS,
  check: checkSessionGrantLaunch,
} as const
const runtime = {
  access: 'constrained',
  reason:
    'runtime creation requires admitted local node.create; use opencove node create agent or opencove node create terminal',
  rejectedFields: {},
  check: () => {},
} as const

// New plugin code starts only by a person's decision. The handlers pass the caller's authority into
// the installation transaction, which judges the plugin's state; these rows document the rule.
const pluginStaysStopped = {
  access: 'constrained',
  reason: 'a plugin an agent installs stays disabled until a person enables it',
  rejectedFields: {},
  check: () => {},
} as const
const pluginDisabledOnly = {
  access: 'constrained',
  reason:
    'agents may change the code of a disabled plugin only; applying code to an enabled plugin is for a person',
  rejectedFields: {},
  check: () => {},
} as const

/**
 * Per-operation constraints on top of the class decision. They apply at every level; an
 * operation listed here is still refused when its class is unavailable at the caller's level.
 */
const SESSION_GRANT_CONSTRAINTS = {
  'agent.prompt': {
    access: 'constrained',
    reason: 'agent terminals can send messages but cannot run provider commands',
    rejectedFields: {},
    check: checkSessionGrantPrompt,
  },
  'agent.reload': {
    access: 'constrained',
    reason:
      'reload only agents your own creation tree started (any agent at the Operator level, or from a terminal the user opened); your own agent only with includingSelf',
    rejectedFields: {},
    // The lineage check needs the durable creation records, so the handler enforces it.
    check: () => {},
  },
  'node.delete': {
    access: 'constrained',
    reason:
      'closing a window ends its running session only when your own creation tree started it (any at the Operator level, or from a terminal the user opened); your own node only with includingSelf',
    rejectedFields: {},
    // The lineage and live-session checks need durable records, so the use case enforces them.
    check: () => {},
  },
  'space.archive': {
    access: 'constrained',
    reason:
      'archiving ends running sessions only when your own creation tree started them (any at the Operator level, or from a terminal the user opened); a Space holding your own node only with includingSelf',
    rejectedFields: {},
    check: () => {},
  },
  'session.stopNode': {
    access: 'constrained',
    reason:
      'stop only sessions your own creation tree started (any session at the Operator level, or from a terminal the user opened)',
    rejectedFields: {},
    check: () => {},
  },
  'session.kill': {
    access: 'constrained',
    reason:
      'stop only sessions your own creation tree started (any session at the Operator level, or from a terminal the user opened)',
    rejectedFields: {},
    check: () => {},
  },
  'node.create': {
    access: 'constrained',
    reason:
      'agent and terminal creation requires a current local canvas session, depth at most 3 and at most 6 live descendants per tree',
    rejectedFields: {},
    check: () => {},
  },
  'note.append': {
    access: 'constrained',
    reason: 'append text only to notes in your project',
    rejectedFields: {},
    check: () => {},
  },
  'terminal.send': {
    access: 'constrained',
    reason:
      'types only into running plain terminals created by your own creation tree; send messages to agents with opencove agent prompt',
    rejectedFields: {},
    // The lineage check needs the durable creation records, so the handler enforces it.
    check: () => {},
  },
  'task.claim': {
    access: 'constrained',
    reason:
      'claim tasks only for your own agents or agents you started in the same project and Space',
    rejectedFields: {},
    check: checkTaskCallerIdentity,
  },
  'task.release': {
    access: 'constrained',
    reason:
      'release tasks only when the holder is your own agent or an agent you started in your project',
    rejectedFields: {},
    check: () => {},
  },
  'plugin.setEnabled': {
    access: 'constrained',
    reason: 'agents may disable a plugin; only a person enables one, because that starts its code',
    rejectedFields: {},
    check: checkPluginSetEnabled,
  },
  'plugin.install': pluginStaysStopped,
  'plugin.git.install': pluginStaysStopped,
  'plugin.git.update': pluginDisabledOnly,
  'plugin.git.apply': pluginDisabledOnly,
  'plugin.reload': pluginDisabledOnly,
  'plugin.rollback': pluginDisabledOnly,
  'pty.spawn': runtime,
  'pty.spawnInMount': runtime,
  'session.launchAgent': launch,
  'session.launchAgentInMount': launch,
  'session.spawnTerminal': runtime,
} as const satisfies Partial<Record<OperationId, ConstrainedRule>>

/** The classes each level may call. `human` and `internal` are never available to a grant. */
const LEVEL_CLASSES: Record<AgentControlLevel, ReadonlySet<OperationClass>> = {
  collaborator: new Set(['read', 'canvas', 'runtime', 'coordinate']),
  operator: new Set(['read', 'canvas', 'runtime', 'coordinate', 'configure']),
}

const settingsPlace = (page: string) => `in OpenCove under Settings → ${page}`
/** Where a person does each human-only action in the GUI. */
const HUMAN_PLACES: Partial<Record<OperationId, string>> = {
  'auth.issueWebSessionTicket': settingsPlace('Worker → Browser Access'),
  'project.add': 'in OpenCove with Add Project in the Sidebar',
  'session.writeNode':
    'by typing in that window; agents send messages with opencove agent prompt, and only a person answers permission prompts and dialogs',
  'worker.config.get': settingsPlace('Worker → Worker Runtime'),
  'worker.config.set': settingsPlace('Worker → Worker Runtime'),
  'worker.shutdown': settingsPlace('Worker → Worker Runtime'),
  'worker.webAccess.setSecurity': settingsPlace('Worker → Browser Access'),
  'worker.webAccess.setSettings': settingsPlace('Worker → Browser Access'),
  'workspace.allocateProjectPlaceholder': 'in OpenCove with Add Project in the Sidebar',
  'workspace.approveRoot': 'in OpenCove with Add Project in the Sidebar',
}
function humanPlace(id: OperationId): string {
  if (id.startsWith('endpoint.') || id.startsWith('mount.')) {
    return settingsPlace('Worker → Remote Connections')
  }
  if (id.startsWith('plugin.')) {
    return settingsPlace('Plugins')
  }
  return HUMAN_PLACES[id] ?? 'in OpenCove'
}

const settingsReason = `only the user can change settings; agent permissions are in ${SESSION_GRANT_FULL_ACCESS_PATH}`
const pluginViewReason =
  'plugin code runs with plugin authority; only an open plugin view calls this'
/** Why OpenCove keeps each internal operation to itself. */
const INTERNAL_REASONS: Partial<Record<OperationId, string>> = {
  'agent.reload.claim': 'only the OpenCove window that performs a reload claims its request',
  'plugin.host.request': pluginViewReason,
  'plugin.invoke': pluginViewReason,
  'plugin.sidebar.items': pluginViewReason,
  'plugin.view.open':
    'only an OpenCove window mounts a plugin view, and a preview view starts plugin code; agents open a plugin window with opencove plugin open',
  'session.attachAgentStateWatcher': 'agent observation is managed by OpenCove',
  'session.detachAgentStateWatcher': 'agent observation is managed by OpenCove',
  'session.prepareOrRevive': 'session recovery is managed by OpenCove',
  'sync.readWorkspaceStateRaw': 'it exposes private settings and credentials',
  'sync.state': 'it exposes private settings and credentials',
  'sync.writeAgentNodePlaceholderScrollback': 'saved agent history is managed by OpenCove',
  'sync.writeNodeScrollback': 'saved terminal history is managed by OpenCove',
  'sync.writeState': settingsReason,
  'sync.writeWorkspaceStateRaw': settingsReason,
  'workspace.ensureDirectory':
    'project directory setup is managed by OpenCove; use opencove fs for approved files',
}

function classDenial(id: OperationId, operationClass: OperationClass): GrantRule {
  switch (operationClass) {
    case 'configure':
      return {
        access: 'deny',
        requires: 'operator_level',
        reason: `it needs the Operator agent control level; a person can turn it on in ${SESSION_GRANT_CONTROL_LEVEL_PATH}`,
      }
    case 'human':
      return {
        access: 'deny',
        requires: 'person',
        reason: `it requires a human decision: only a person can do this, ${humanPlace(id)}`,
      }
    default:
      return {
        access: 'deny',
        requires: 'opencove',
        reason: INTERNAL_REASONS[id] ?? 'OpenCove manages this itself; no command needs it',
      }
  }
}

function deriveRule(id: OperationId, level: AgentControlLevel): GrantRule {
  const operationClass = OPERATION_CLASSES[id]
  if (!LEVEL_CLASSES[level].has(operationClass)) {
    return classDenial(id, operationClass)
  }
  return Object.hasOwn(SESSION_GRANT_CONSTRAINTS, id)
    ? SESSION_GRANT_CONSTRAINTS[id as keyof typeof SESSION_GRANT_CONSTRAINTS]
    : allow
}
function derivePolicy(level: AgentControlLevel): Record<OperationId, GrantRule> {
  const ids = Object.keys(OPERATION_CLASSES) as OperationId[]
  return Object.fromEntries(ids.map(id => [id, deriveRule(id, level)])) as Record<
    OperationId,
    GrantRule
  >
}

// Derived from operation class, level and the constraints above: no row is decided by hand.
// The collaborator table is the pre-level policy, pinned decision by decision in
// tests/contract/controlSurface/sessionGrantLevels.collaborator.spec.ts.
export const SESSION_GRANT_POLICY = derivePolicy('collaborator')
const OPERATOR_GRANT_POLICY = derivePolicy('operator')

export function sessionGrantRule(id: string, level: AgentControlLevel = 'collaborator'): GrantRule {
  const policy = level === 'operator' ? OPERATOR_GRANT_POLICY : SESSION_GRANT_POLICY
  return Object.hasOwn(policy, id)
    ? policy[id as OperationId]
    : {
        access: 'deny',
        requires: 'opencove',
        reason: 'use opencove api ops to find an available operation',
      }
}
