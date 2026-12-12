import type {
  ArchiveSpaceResult,
  MoveSpaceInput,
  SpaceMoveReference,
} from '../../../shared/contracts/dto/spaceLifecycle'
import { defineCommand, type Command, type CommandArgs, type CommandContext } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
import { resolveSelectors } from '../core/selectors'
import { visibleText } from '../core/visibleText'
import { declaredOutput } from './declaredOutput'

// Adapt --to/--near to the shared selector resolver without adding selector kinds to core.
const targetResolvers: Record<'space' | 'node', Command> = {
  space: defineCommand({
    path: ['space', 'move'],
    summary: 'Resolve a space selector',
    connect: true,
    options: {
      space: { type: 'string', description: 'Space', defaultSelf: false },
      project: { type: 'string', description: 'Project', defaultSelf: false },
    },
  }),
  node: defineCommand({
    path: ['space', 'move'],
    summary: 'Resolve a node selector',
    connect: true,
    options: {
      node: { type: 'string', description: 'Node', defaultSelf: false },
      project: { type: 'string', description: 'Project', defaultSelf: false },
    },
  }),
}

async function resolveTarget(
  ctx: CommandContext,
  kind: 'space' | 'node',
  selector: string,
  // --project narrows every lookup of this command, as it does for --space.
  project: unknown = ctx.explicitOptions?.has('project') ? ctx.options.project : undefined,
): Promise<string> {
  const args: CommandArgs = {
    positionals: [],
    options: { [kind]: selector, ...(project !== undefined ? { project } : {}) },
    explicitOptions: new Set([kind, ...(project !== undefined ? ['project'] : [])]),
  }
  await resolveSelectors(targetResolvers[kind], args, ctx.io, ctx.invoke)
  return String(args.options[kind])
}

/**
 * --near accepts a Space or a node; @self and @parent always mean nodes. `project` scopes the
 * lookup (default: --project when given).
 */
export async function resolveNear(
  ctx: CommandContext,
  selector: string,
  project?: unknown,
): Promise<SpaceMoveReference> {
  if (selector !== '@self' && selector !== '@parent') {
    try {
      return { kind: 'space', spaceId: await resolveTarget(ctx, 'space', selector, project) }
    } catch (error) {
      if (!(error instanceof CliError) || error.code !== 'space.not_found') {
        throw error
      }
    }
  }
  try {
    return { kind: 'node', nodeId: await resolveTarget(ctx, 'node', selector, project) }
  } catch (error) {
    if (error instanceof CliError && error.code === 'node.not_found') {
      throw withMessage(
        error,
        `No space or node matches --near ${JSON.stringify(selector)}. Nothing was changed.`,
        undefined,
        ['opencove space list', 'opencove node list'],
      )
    }
    throw error
  }
}

function parseBy(value: unknown): { dx: number; dy: number } {
  const match = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(value))
  if (!match) {
    usage('--by must be two numbers separated by a comma, for example --by 200,-50')
  }
  return { dx: Number(match[1]), dy: Number(match[2]) }
}

function moveInput({ options: o }: CommandArgs): MoveSpaceInput {
  const hasX = o.x !== undefined
  const hasY = o.y !== undefined
  if (hasX !== hasY) {
    usage('--x and --y must be given together')
  }
  const placements = [hasX, o.by !== undefined, o.near !== undefined].filter(Boolean).length
  if (placements > 1) {
    usage('Choose one placement: --x/--y, --by or --near')
  }
  if (placements === 0 && o.to === undefined && !o['root-canvas']) {
    usage('Supply a placement (--x/--y, --by or --near) or a destination (--to or --root-canvas)')
  }
  return {
    spaceId: String(o.space),
    ...(hasX ? { position: { x: Number(o.x), y: Number(o.y) } } : {}),
    ...(o.by !== undefined ? { by: parseBy(o.by) } : {}),
    // Resolved in execute (a Space or a node); until then the selector only has to be well formed.
    ...(o.near !== undefined ? { near: { kind: 'space', spaceId: String(o.near) } } : {}),
    ...(o.to !== undefined ? { to: { kind: 'space', spaceId: String(o.to) } } : {}),
    ...(o['root-canvas'] ? { to: { kind: 'root' } } : {}),
    ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
    ...(o['dry-run'] ? { dryRun: true } : {}),
  }
}

export const spaceMoveCommand = defineCommand({
  path: ['space', 'move'],
  summary: 'Move a space with everything in it, or nest or un-nest it',
  usage:
    '--space <selector> [--x <n> --y <n> | --by <dx,dy> | --near <space or node>] [--to <space> | --root-canvas] [--allow-overlap] [--dry-run]',
  description:
    'Everything inside moves by the same offset; membership and running sessions are unchanged. With --to the new parent grows to fit it; a Space cannot move into itself or a Space inside it. --near, --to and --root-canvas alone place it automatically (an un-nested Space lands beside its old parent).',
  connect: true,
  operation: 'space.move',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Space to move',
    },
    x: { type: 'number', valueName: 'n', description: 'New left edge' },
    y: { type: 'number', valueName: 'n', description: 'New top edge' },
    by: { type: 'string', valueName: 'dx,dy', description: 'Shift by an offset, e.g. 200,-50' },
    near: {
      type: 'string',
      valueName: 'selector',
      description: 'Place next to this Space or node',
    },
    to: {
      type: 'string',
      valueName: 'selector',
      // Resolved like node move --to: after the Space it receives, before buildInput.
      selector: 'space',
      conflicts: ['root-canvas'],
      description: 'Destination Space (nest inside it)',
    },
    'root-canvas': {
      type: 'boolean',
      description: 'Destination: the root canvas (top-level)',
    },
    'allow-overlap': {
      type: 'boolean',
      description: 'Allow overlapping a sibling Space, never a node',
    },
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
  },
  render: declaredOutput(
    [
      'changed',
      'revision',
      'dryRun',
      'id',
      'name',
      'projectId',
      'parentSpaceId',
      'previousParentSpaceId',
      'rect',
      'previousRect',
      'delta',
      'movedSpaceIds',
      'movedNodeIds',
      'resizedSpaceIds',
      'warnings',
    ],
    { changed: true },
  ),
  examples: [
    'opencove space move --space Review --by 400,0',
    'opencove space move --space Review --near Progress',
    'opencove space move --space Review --to Sprint --dry-run',
    'opencove space move --space space-123 --root-canvas',
  ],
  buildInput: moveInput,
  async execute(ctx) {
    const o = ctx.options
    const input: MoveSpaceInput = { ...(ctx.input as MoveSpaceInput) }
    if (o.near !== undefined) {
      input.near = await resolveNear(ctx, String(o.near))
    }
    try {
      return await ctx.invoke('space.move', input)
    } catch (error) {
      if (error instanceof CliError && error.code === 'layout.would_overlap') {
        throw withMessage(
          error,
          error.message,
          'Place it next to another Space or node with --near instead, or repeat the command with --allow-overlap to accept the overlap.',
        )
      }
      throw error
    }
  },
})

export const spaceArchiveCommand = defineCommand({
  path: ['space', 'archive'],
  summary: 'Archive a Space and everything inside it, as Archive in the app does',
  usage:
    '--space <selector> [--dry-run] [--delete-worktree] [--delete-branch] [--discard-uncommitted] [--including-self]',
  description:
    'Archives at once; --dry-run first lists what is in scope, what would be lost and flags the real run needs. Nodes leave the canvas (saved: in the record the app shows, never restored). Sessions stop unless kept (managed Claude). Worktrees and branches stay without --delete-worktree / --delete-branch (worktree archive removes only the worktree).',
  connect: true,
  mutation: true,
  operation: 'space.archive',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Space to archive',
    },
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
    'delete-worktree': {
      type: 'boolean',
      description: 'Also remove the Git worktrees of Spaces in scope',
    },
    'delete-branch': {
      type: 'boolean',
      description: 'Also delete their branches; requires --delete-worktree',
    },
    'discard-uncommitted': {
      type: 'boolean',
      description: 'Allow losing uncommitted changes or unmerged branches',
    },
    'including-self': {
      type: 'boolean',
      description: 'Allow it to include your own node (ends your session)',
    },
  },
  render: declaredOutput(
    [
      'changed',
      'revision',
      'dryRun',
      'projectId',
      'spaceId',
      'name',
      'archiveRecordId',
      'spaces',
      'nodes',
      'sessions',
      'worktrees',
      'wouldLose',
      'requiresIncludingSelf',
      'requiresDiscardUncommitted',
      'runtimeCleanup',
      'warnings',
    ],
    { changed: true },
  ),
  examples: [
    'opencove space archive --space Review --dry-run',
    'opencove space archive --space Review',
    'opencove space archive --space space-123 --delete-worktree --delete-branch',
  ],
  buildInput({ options: o }) {
    if (o['delete-branch'] && !o['delete-worktree']) {
      usage('--delete-branch requires --delete-worktree')
    }
    return {
      spaceId: String(o.space),
      ...(o['dry-run'] ? { dryRun: true } : {}),
      ...(o['delete-worktree'] ? { deleteWorktree: true } : {}),
      ...(o['delete-branch'] ? { deleteBranch: true } : {}),
      ...(o['discard-uncommitted'] ? { discardUncommitted: true } : {}),
      ...(o['including-self'] ? { includingSelf: true } : {}),
    }
  },
  // A dry run says what would happen to each worktree and branch in its one sentence.
  dryRunClause: value => {
    const said = worktreeFates(value as ArchiveSpaceResult, true)
    return said ? `would archive the Space; ${said}` : undefined
  },
  async execute(ctx) {
    try {
      const result = (await ctx.invoke('space.archive', ctx.input)) as ArchiveSpaceResult
      const said = result.dryRun ? null : worktreeFates(result, false)
      if (said) {
        ctx.io.stderr.write(`${said.charAt(0).toUpperCase()}${said.slice(1)}.\n`)
      }
      return result
    } catch (error) {
      if (!(error instanceof CliError)) {
        throw error
      }
      const hint =
        error.code === 'worktree.remove_uncommitted_changes'
          ? `Commit or merge the work first, keep it by omitting --delete-worktree and --delete-branch, or repeat the command with --discard-uncommitted to destroy it.`
          : undefined
      if (hint) {
        throw withMessage(error, error.message, hint)
      }
      throw error
    }
  },
})

/**
 * What happens to each worktree and its branch, read from the result's own fields: one clause per
 * worktree, e.g. "worktree /trees/fix removed; branch fix/empty-password kept". Null without one.
 */
function worktreeFates(result: ArchiveSpaceResult, dryRun: boolean): string | null {
  const clauses = (result.worktrees ?? []).map(worktree => {
    const word = (done: string, would: string) => (dryRun ? would : done)
    const removed = dryRun ? worktree.action === 'delete' : worktree.removed === true
    const tree = `worktree ${visibleText(worktree.path)} ${
      worktree.error && !removed
        ? `${word('could not be removed', 'would fail')} (${visibleText(worktree.error)})`
        : removed
          ? word('removed', 'would be removed')
          : word('kept', 'would be kept')
    }`
    if (!worktree.branch) {
      return tree
    }
    const deleted = dryRun
      ? worktree.action === 'delete' && worktree.deleteBranch
      : typeof worktree.deletedBranch === 'string'
    return `${tree}; branch ${visibleText(worktree.branch)} ${
      deleted ? word('deleted', 'would be deleted') : word('kept', 'would be kept')
    }`
  })
  return clauses.length ? clauses.join('; ') : null
}
