import type { LineageQuota } from '../../../shared/contracts/dto/nodeLineage'
import type { TextOutputContext, OperationId } from './command'
import { usage } from './errors'

export type Invoke = (id: OperationId, payload: unknown) => Promise<unknown>
export interface CallerIdentity {
  lineageQuota?: LineageQuota
  /** False when this terminal runs for a canvas on another Worker; absent on older Workers. */
  canvasReachable?: boolean
  /** Effective agent control level of this caller; absent on older Workers and non-grant callers. */
  controlLevel?: string
  /** The person's saved level; null when the Worker could not read it. */
  controlLevelSetting?: string | null
  caller: string
  scope: string
  projectId: string | null
  spaceId: string | null
  nodeId: string | null
  sessionId: string | null
}

/** The guide that states the access rules in full. */
export const ACCESS_GUIDE = 'opencove skill access'

/**
 * What each agent control level allows, in the words of the access guide; the one source for
 * whoami's `access.allows` and the errors topic. `person` is a caller without a session grant.
 */
export const ACCESS_LEVEL_RULES = {
  collaborator:
    'Writes only in its own project; ends or restarts only sessions it or an agent it started began; settings, plugins and adding projects are refused.',
  operator:
    'Everything a person can do in the app, in any project: plugins, settings, projects, any agent (stop, restart, claim or release its task).',
  person: 'No session grant: a person’s terminal or token, not limited by an agent level.',
} as const

export interface CallerAccess {
  level: string | null
  allows: string
  guide: string
}

/** The caller's level in words; undefined when a grant's level is not reported (older Worker). */
export function callerAccess(identity: CallerIdentity): CallerAccess | undefined {
  if (identity.caller !== 'session-grant') {
    return { level: null, allows: ACCESS_LEVEL_RULES.person, guide: ACCESS_GUIDE }
  }
  const level = identity.controlLevel
  return level === 'collaborator' || level === 'operator'
    ? { level, allows: ACCESS_LEVEL_RULES[level], guide: ACCESS_GUIDE }
    : undefined
}

/** Only these public fields may leave the CLI; credentials never enter the projection. */
export function callerIdentity(value: unknown, includeTree = false): CallerIdentity {
  const wire = value as Record<string, unknown>
  const id = (key: string) => (typeof wire[key] === 'string' && wire[key] ? wire[key] : null)
  const quota = wire.lineageQuota as LineageQuota | undefined
  return {
    ...(quota
      ? {
          lineageQuota: {
            ...(includeTree && Array.isArray(quota.nodes)
              ? {
                  nodes: quota.nodes.map(node => ({
                    nodeId: node.nodeId,
                    title: node.title,
                    kind: node.kind,
                    depth: node.depth,
                    spawnedBy: node.spawnedBy ?? null,
                    sessionId: node.sessionId ?? null,
                    sessionStartedAt: node.sessionStartedAt ?? null,
                    state: node.state,
                  })),
                }
              : {}),
            depth: quota.depth,
            maxDepth: quota.maxDepth,
            liveInTree: quota.liveInTree,
            maxLiveInTree: quota.maxLiveInTree,
            ...(quota.remainingLiveInTree !== undefined
              ? { remainingLiveInTree: quota.remainingLiveInTree }
              : {}),
          },
        }
      : {}),
    caller: String(wire.kind),
    scope: String(wire.scopeTier),
    projectId: id('projectId'),
    spaceId: id('spaceId'),
    nodeId: id('nodeId'),
    sessionId: id('sessionId'),
    ...(typeof wire.canvasReachable === 'boolean' ? { canvasReachable: wire.canvasReachable } : {}),
    ...(typeof wire.controlLevel === 'string' ? { controlLevel: wire.controlLevel } : {}),
    ...(typeof wire.controlLevelSetting === 'string' || wire.controlLevelSetting === null
      ? { controlLevelSetting: wire.controlLevelSetting }
      : {}),
  }
}

export const identityFields = [
  'caller',
  'scope',
  'projectId',
  'spaceId',
  'nodeId',
  'sessionId',
  'lineageQuota',
  'canvasReachable',
  'controlLevel',
  'controlLevelSetting',
  ...['depth', 'maxDepth', 'liveInTree', 'maxLiveInTree', 'remainingLiveInTree'].map(
    field => `lineageQuota.${field}`,
  ),
]

export function selfUnavailable(kind: string): never {
  usage(
    `@self for ${kind} only works inside an OpenCove terminal.`,
    'It reads OPENCOVE_NODE_ID, OPENCOVE_SPACE_ID and OPENCOVE_PROJECT_ID, with system.whoami as a fallback for a session token.',
  )
}

/** Per-run cache only. Environment values locate targets; the server retains authority. */
export function sessionIdentity(env: Record<string, string | undefined>, invoke: Invoke) {
  let pending: Promise<CallerIdentity> | undefined
  const whoami = () => (pending ??= invoke('system.whoami', {}).then(callerIdentity))
  return {
    whoami,
    async self(kind: 'node' | 'space' | 'project'): Promise<string> {
      const fromEnv = env[`OPENCOVE_${kind.toUpperCase()}_ID`]
      if (env.OPENCOVE_ENV === '1' && fromEnv) {
        return fromEnv
      }
      const identity = await whoami()
      const id = identity[`${kind}Id`]
      if (identity.caller === 'session-grant' && kind === 'node' && !id) {
        usage(
          'This session is not bound to a canvas node.',
          'Use --node <selector> to choose a node, or --space <selector> for node list and node create.',
        )
      }
      if (identity.caller === 'session-grant' && kind === 'space' && !id && !identity.nodeId) {
        usage(
          'This session has no Space.',
          'Use --space <selector> to choose a Space, or --project <selector> for project scope.',
        )
      }
      if (identity.caller === 'session-grant' && kind === 'space' && !id) {
        usage(
          'This OpenCove terminal does not belong to a space.',
          'Use --space <selector> to choose a space, or inspect your project context.',
          ['opencove context'],
        )
      }
      if (identity.caller !== 'session-grant' || !id) {
        selfUnavailable(kind)
      }
      return id
    },
  }
}

export function lineageQuotaSummary(quota: LineageQuota): string {
  return `Agents: ${quota.liveInTree} of ${quota.maxLiveInTree} running in your tree; depth ${quota.depth} of ${quota.maxDepth}\n`
}

/** Only default interactive identity output may append prose to the JSON value. */
export function identityText(
  value: unknown,
  { io, options, render }: TextOutputContext,
): string | undefined {
  if (!io.stdout.isTTY || options.pretty || options.output || options.fields !== undefined) {
    return undefined
  }
  const result = value as {
    self?: CallerIdentity
    lineageQuota?: LineageQuota
    access?: CallerAccess
  }
  const quota = (result.self ?? result).lineageQuota
  const lines = [
    ...(quota ? [lineageQuotaSummary(quota)] : []),
    ...(result.access ? [accessSummary(result.access)] : []),
  ]
  return lines.length ? render() + lines.join('') : undefined
}

function accessSummary(access: CallerAccess): string {
  return `Access: ${access.level ?? 'no grant'}. ${access.allows} (${access.guide})\n`
}
