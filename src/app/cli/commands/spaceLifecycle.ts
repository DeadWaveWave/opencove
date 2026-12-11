import type {
  MoveSpaceInput,
  SpaceMoveReference,
} from '../../../shared/contracts/dto/spaceLifecycle'
import { defineCommand, type Command, type CommandArgs, type CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { resolveSelectors } from '../core/selectors'
import { shellWord } from '../core/shellWord'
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
): Promise<string> {
  // --project narrows every lookup of this command, as it does for --space.
  const project = ctx.explicitOptions?.has('project') ? ctx.options.project : undefined
  const args: CommandArgs = {
    positionals: [],
    options: { [kind]: selector, ...(project !== undefined ? { project } : {}) },
    explicitOptions: new Set([kind, ...(project !== undefined ? ['project'] : [])]),
  }
  await resolveSelectors(targetResolvers[kind], args, ctx.io, ctx.invoke)
  return String(args.options[kind])
}

/** --near accepts a Space or a node; @self and @parent always mean nodes. */
async function resolveNear(ctx: CommandContext, selector: string): Promise<SpaceMoveReference> {
  if (selector !== '@self' && selector !== '@parent') {
    try {
      return { kind: 'space', spaceId: await resolveTarget(ctx, 'space', selector) }
    } catch (error) {
      if (!(error instanceof CliError) || error.code !== 'space.not_found') {
        throw error
      }
    }
  }
  try {
    return { kind: 'node', nodeId: await resolveTarget(ctx, 'node', selector) }
  } catch (error) {
    if (error instanceof CliError && error.code === 'node.not_found') {
      throw new CliError(
        'node.not_found',
        1,
        `No space or node matches --near ${JSON.stringify(selector)}. Nothing was changed.`,
        'Run "opencove space list" or "opencove node list" to find a reference.',
        error.details,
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
    'Moves the space boundary, its member nodes and the spaces inside it by the same offset; membership and running sessions are unchanged. Place it at --x/--y, shift it --by dx,dy, or put it next to a space or node with --near (@self means your node). --to nests it in another space and --root-canvas makes it top-level; a space cannot move into itself or a space inside it, and the new parent grows to contain it. A result that newly overlaps a sibling space is refused (layout.would_overlap) unless --allow-overlap is given. Returns {changed, revision, rect, previousRect, delta, parentSpaceId, movedSpaceIds, movedNodeIds, resizedSpaceIds, warnings}.',
  connect: true,
  operation: 'space.move',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Select the space to move',
    },
    x: { type: 'number', valueName: 'n', description: 'New left edge of the space' },
    y: { type: 'number', valueName: 'n', description: 'New top edge of the space' },
    by: { type: 'string', valueName: 'dx,dy', description: 'Shift by an offset, e.g. 200,-50' },
    near: {
      type: 'string',
      valueName: 'selector',
      description: 'Place next to a space or node; @self is your node',
    },
    to: {
      type: 'string',
      valueName: 'selector',
      // Resolved like node move --to: after the Space it receives, before buildInput.
      selector: 'space',
      conflicts: ['root-canvas'],
      description: 'Nest inside this space',
    },
    'root-canvas': {
      type: 'boolean',
      description: 'Make the space top-level on the root canvas',
    },
    'allow-overlap': {
      type: 'boolean',
      description: 'Accept a result that newly overlaps a sibling space',
    },
    'dry-run': { type: 'boolean', description: 'Report the move without saving it' },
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
    'opencove space move --space "Review" --by 400,0',
    'opencove space move --space "Review" --near "Planning"',
    'opencove space move --space "Review" --to "Sprint" --dry-run',
    'opencove space move --space space-123 --root-canvas --x 0 --y 1200',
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
        const space = shellWord(input.spaceId)
        throw new CliError(
          error.code,
          error.exitCode,
          error.message,
          `Place it next to another space or node instead: "opencove space move --space ${space} --near <selector>". To accept the overlap, repeat the command with --allow-overlap.`,
          error.details,
        )
      }
      throw error
    }
  },
})

export const spaceArchiveCommand = defineCommand({
  path: ['space', 'archive'],
  summary: 'Archive a space and everything inside it',
  usage:
    '--space <selector> [--dry-run] [--delete-worktree] [--delete-branch] [--discard-uncommitted] [--including-self]',
  description:
    'The same as Archive in OpenCove: stops the sessions of every node in the space and the spaces inside it, removes those nodes and spaces from the canvas, and saves an archive record you can review in OpenCove. Archived spaces cannot be restored. Git worktrees and branches are kept unless --delete-worktree / --delete-branch are given; deleting work with uncommitted changes or an unmerged branch is refused unless --discard-uncommitted is given. A space that contains your own node is refused unless --including-self is given. Run with --dry-run first: it lists the spaces, nodes, sessions and worktrees in scope, what would be lost and which flags a real run needs, and changes nothing.',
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
      description: 'Select the space to archive',
    },
    'dry-run': { type: 'boolean', description: 'List the scope without changing anything' },
    'delete-worktree': {
      type: 'boolean',
      description: 'Also remove the Git worktrees of spaces in scope',
    },
    'delete-branch': {
      type: 'boolean',
      description: 'Also delete their branches; requires --delete-worktree',
    },
    'discard-uncommitted': {
      type: 'boolean',
      description: 'Allow deletion to destroy uncommitted changes or unmerged branches',
    },
    'including-self': {
      type: 'boolean',
      description: 'Allow archiving the space that contains your own node',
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
    'opencove space archive --space "Review" --dry-run',
    'opencove space archive --space "Review"',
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
  async execute(ctx) {
    try {
      return await ctx.invoke('space.archive', ctx.input)
    } catch (error) {
      if (!(error instanceof CliError)) {
        throw error
      }
      const space = shellWord(String(ctx.options.space))
      const reason = (error.details as { reason?: unknown } | undefined)?.reason
      const hint =
        reason === 'including_self_required'
          ? `Review the scope with "opencove space archive --space ${space} --dry-run"; to archive it anyway, repeat the command with --including-self.`
          : error.code === 'worktree.remove_uncommitted_changes'
            ? `Commit or merge the work first, keep it by omitting --delete-worktree and --delete-branch, or repeat the command with --discard-uncommitted to destroy it.`
            : undefined
      if (hint) {
        throw new CliError(error.code, error.exitCode, error.message, hint, error.details)
      }
      throw error
    }
  },
})
