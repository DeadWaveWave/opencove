import { OPERATION_CLASSES, type OperationId } from './operationClasses'

type GrantWriteClass = 'canvas' | 'runtime' | 'coordinate'

/** Every operation that writes the canvas, runs something or coordinates agents. */
export type GrantWriteOperationId = {
  [K in OperationId]: (typeof OPERATION_CLASSES)[K] extends GrantWriteClass ? K : never
}[OperationId]

/**
 * Where an operation's targets are in its (validated) payload. A path is dot-separated; an array
 * on the way contributes each element. `node`, `space` and `session` ids are resolved to the
 * project that holds them; `project` ids are projects; `mount` ids are resolved to the project the
 * mount belongs to (a remote mount is reachable through no approved folder of the caller's own).
 */
export type GrantTargetFields = {
  readonly node?: readonly string[]
  readonly space?: readonly string[]
  readonly project?: readonly string[]
  readonly session?: readonly string[]
  readonly mount?: readonly string[]
}

/** Not a canvas target; the reason says what governs the operation instead. */
export type GrantNoProjectTarget = { readonly none: string }

const FILES = 'its target is a file or folder, governed by the approved folders, not a project'
/** A file write in a mount: the mount's project is the target, the approved folders still apply. */
const MOUNT = { mount: ['mountId'] } as const
const SPAWN = 'runtime creation is admitted only through node.create, which is checked'
const VIEW = 'its target is an open plugin view handle, not a canvas node'

/**
 * The single table the project rule reads: exhaustive over canvas/runtime/coordinate operations
 * (a new operation of those classes fails `pnpm check` until it is listed here).
 */
export const GRANT_WRITE_TARGETS = {
  'agent.history.clear': { node: ['nodeId'] },
  'agent.prompt': { node: ['nodeId'], session: ['sessionId'] },
  'agent.reload': { node: ['nodeId'] },
  'canvas.arrange': { project: ['projectId'], space: ['spaceId'] },
  'canvas.focus': {
    node: ['target.nodeId'],
    space: ['target.locator.spaceId'],
    project: ['target.locator.projectId'],
  },
  'filesystem.copyEntry': { none: FILES },
  'filesystem.copyEntryInMount': MOUNT,
  'filesystem.createDirectory': { none: FILES },
  'filesystem.createDirectoryInMount': MOUNT,
  'filesystem.deleteEntry': { none: FILES },
  'filesystem.deleteEntryInMount': MOUNT,
  'filesystem.moveEntry': { none: FILES },
  'filesystem.moveEntryInMount': MOUNT,
  'filesystem.renameEntry': { none: FILES },
  'filesystem.renameEntryInMount': MOUNT,
  'filesystem.writeFileText': { none: FILES },
  'filesystem.writeFileTextInMount': MOUNT,
  'gitWorktree.create': { none: FILES },
  'gitWorktree.createInMount': MOUNT,
  'gitWorktree.remove': { none: FILES },
  'gitWorktree.removeInMount': MOUNT,
  'gitWorktree.renameBranch': { none: FILES },
  'gitWorktree.renameBranchInMount': MOUNT,
  'node.convert': { node: ['nodeId'] },
  'node.create': {
    project: ['projectId', 'space.projectId'],
    space: ['space.spaceId'],
    node: ['near.nodeId', 'data.taskNodeId'],
  },
  'node.delete': { node: ['nodeId', 'nodeIds'] },
  'node.move': { node: ['nodeIds', 'placement.nodeId'], space: ['to.spaceId'] },
  'node.update': { node: ['nodeId'] },
  'note.append': { node: ['nodeId'] },
  'note.create': { space: ['spaceId'] },
  'plugin.view.close': { none: VIEW },
  'plugin.view.setTitle': { none: VIEW },
  'pty.spawn': { none: SPAWN },
  'pty.spawnInMount': { none: SPAWN },
  'session.kill': { node: ['nodeId'], session: ['sessionId'] },
  'session.launchAgent': { none: SPAWN },
  'session.launchAgentInMount': { none: SPAWN },
  'session.spawnTerminal': { none: SPAWN },
  'session.stopNode': { node: ['nodeId'], session: ['sessionId'] },
  'space.archive': { space: ['spaceId'] },
  'space.create': {
    project: ['projectId'],
    node: ['nodeIds', 'near.nodeId'],
    space: ['near.spaceId'],
  },
  'space.createChild': {
    project: ['projectId'],
    space: ['parentSpaceId'],
    node: ['initialNodeIds'],
  },
  'space.move': {
    space: ['spaceId', 'to.spaceId', 'near.spaceId'],
    node: ['near.nodeId'],
  },
  'space.update': { space: ['spaceId'] },
  'task.claim': { node: ['taskNodeId', 'agentNodeId'] },
  'task.release': { node: ['taskNodeId'] },
  'terminal.send': { node: ['nodeId'] },
  'website.control': { node: ['nodeId'] },
  'website.navigate': { node: ['nodeId'] },
  'worktree.archive': { space: ['spaceId'] },
  'worktree.create': { space: ['spaceId'] },
} as const satisfies Record<GrantWriteOperationId, GrantTargetFields | GrantNoProjectTarget>

export function grantWriteTargets(id: string): GrantTargetFields | GrantNoProjectTarget | null {
  return Object.hasOwn(GRANT_WRITE_TARGETS, id)
    ? GRANT_WRITE_TARGETS[id as GrantWriteOperationId]
    : null
}

function valuesAt(value: unknown, path: readonly string[]): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(item => valuesAt(item, path))
  }
  if (path.length === 0) {
    return typeof value === 'string' && value.length > 0 ? [value] : []
  }
  if (!value || typeof value !== 'object') {
    return []
  }
  const [head, ...rest] = path
  return Object.hasOwn(value, head) ? valuesAt((value as Record<string, unknown>)[head], rest) : []
}

export type GrantTargetIds = {
  node: string[]
  space: string[]
  project: string[]
  session: string[]
  mount: string[]
}

/** The ids a payload targets, by kind; empty for an operation without a project target. */
export function grantTargetIds(id: string, payload: unknown): GrantTargetIds {
  const fields = grantWriteTargets(id)
  const read = (paths: readonly string[] | undefined) =>
    (paths ?? []).flatMap(path => valuesAt(payload, path.split('.')))
  if (!fields || 'none' in fields) {
    return { node: [], space: [], project: [], session: [], mount: [] }
  }
  return {
    node: read(fields.node),
    space: read(fields.space),
    project: read(fields.project),
    session: read(fields.session),
    mount: read(fields.mount),
  }
}
