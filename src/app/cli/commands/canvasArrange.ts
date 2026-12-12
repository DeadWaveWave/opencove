import type { CanvasArrangeResult } from '../../../shared/contracts/dto/canvasArrange'
import { defineCommand, type CommandContext } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

export const canvasArrangeCommand = defineCommand({
  path: ['canvas', 'arrange'],
  summary: "Tidy a project's canvas or one Space, like Arrange in the app",
  usage: '[--space <selector>] [--project <selector>] [--dry-run]',
  description:
    'Moves windows at once; --dry-run previews. Without --space, Spaces move as blocks above loose windows; with --space its contents move (child Spaces whole) and it fits around them. Windows snap to standard sizes unless "Preserve window sizes" is on; membership never changes.',
  connect: true,
  operation: 'canvas.arrange',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      defaultSelf: false,
      description: 'Arrange inside this Space instead of the root canvas',
    },
    project: {
      type: 'string',
      valueName: 'selector',
      description: "Arrange this project's root canvas",
    },
    'dry-run': {
      type: 'boolean',
      description: 'Report what would change without writing',
    },
  },
  render: declaredOutput(
    [
      'changed',
      'revision',
      'projectId',
      'spaceId',
      'dryRun',
      'moved',
      'nodes',
      'spaces',
      'warnings',
      'overlaps',
    ],
    {
      changed: true,
      revision: 42,
      projectId: 'project-123',
      spaceId: null,
      moved: { nodes: 0, spaces: 0 },
      nodes: [],
    },
  ),
  examples: [
    'opencove canvas arrange',
    'opencove canvas arrange --dry-run',
    'opencove canvas arrange --space Review',
  ],
  async execute(ctx) {
    const result = (await ctx.invoke('canvas.arrange', ctx.input)) as CanvasArrangeResult
    writeOverlapNotice(result, ctx)
    return result
  },
  buildInput({ options: o }) {
    if (o.space === undefined && o.project === undefined) {
      usage(
        'Supply --project or --space to choose what to arrange. Nothing was changed.',
        undefined,
        ['opencove project list', 'opencove space list'],
      )
    }
    // A Space names its own project; sending both could only disagree.
    return {
      ...(o.space !== undefined ? { spaceId: o.space } : { projectId: o.project }),
      ...(o['dry-run'] === true ? { dryRun: true } : {}),
    }
  },
})

/**
 * A grown Space may now overlap a neighbour; the app allows it, so the arrange succeeds and says
 * so in one sentence, naming the arrange that separates them.
 */
function writeOverlapNotice(
  result: CanvasArrangeResult,
  ctx: Pick<CommandContext, 'io' | 'options'>,
) {
  const [first, ...rest] = result.overlaps ?? []
  if (!first || ctx.options.quiet === true) {
    return
  }
  const other =
    first.with.kind === 'space'
      ? `Space ${JSON.stringify(first.with.name)}`
      : `${first.with.nodeKind} ${JSON.stringify(first.with.name)}`
  const verb = result.dryRun ? 'would overlap' : 'now overlaps'
  const more = rest.length > 0 ? ` (and ${rest.length} more)` : ''
  const separate = first.parentSpaceId
    ? `"opencove canvas arrange --space ${first.parentSpaceId}"`
    : '"opencove canvas arrange" (the whole canvas)'
  ctx.io.stderr.write(
    `Space ${JSON.stringify(first.spaceName)} ${verb} ${other}${more}; ${separate} separates them.\n`,
  )
}
