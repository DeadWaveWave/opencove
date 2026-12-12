import type { UpdateSpaceResult } from '../../../shared/contracts/dto/spaceUpdate'
import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { allowOverlapOption, geometryOptions, requestedFrame } from './nodeGeometry'
import { LABEL_COLORS } from '../../../shared/types/labelColor'

const frameFields = ['x', 'y', 'width', 'height'] as const

export const spaceUpdateCommand = defineCommand({
  path: ['space', 'update'],
  summary: 'Rename, recolor or resize a space',
  usage:
    '--space <selector> [--name <text>] [--color <label|none>] [--x|--y|--width|--height <n> | --grow <n>] [--dry-run]',
  description:
    'Changes the boundary without moving any member node or child space: requested x and y may also be adjusted to keep contents inside; ancestors grow. A new sibling overlap is refused (layout.would_overlap) unless --allow-overlap; covering a non-member node always is. --grow stops each side short of both (grow_limited, grown); a space also grows by itself as nodes are added. To move a space together with its contents, use opencove space move.',
  connect: true,
  operation: 'space.update',
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Select the space',
    },
    name: {
      type: 'string',
      valueName: 'text',
      description: 'Set a nonblank name',
    },
    color: {
      type: 'string',
      valueName: 'label|none',
      choices: [...LABEL_COLORS, 'none'],
      description: 'Set the label color, or none to clear it',
    },
    ...geometryOptions,
    frame: {
      type: 'json',
      valueName: 'json',
      description:
        'Set x, y, width and height as one JSON object; prefer --x, --y, --width, --height',
    },
    grow: {
      type: 'number',
      valueName: 'n',
      description: 'Move each side out by up to n',
    },
    'allow-overlap': allowOverlapOption,
    'dry-run': { type: 'boolean', description: 'Report without saving' },
  },
  render: declaredOutput(
    [
      'id',
      'name',
      'projectId',
      'parentSpaceId',
      'rect',
      ...frameFields.map(key => `rect.${key}`),
      'directoryPath',
      'movedNodeIds',
      'labelColor',
      'frameAdjusted',
      'appliedFrame',
      ...frameFields.map(key => `appliedFrame.${key}`),
      'changed',
      'dryRun',
      'revision',
      'from',
      'to',
      'grown',
      'growLimitedBy',
      'warnings',
    ],
    { id: 'space-123' },
  ),
  examples: [
    'opencove space update --space @self --name "Review"',
    'opencove space update --space "Review" --width 1200 --height 800',
    'opencove space update --space "Review" --grow 100 --dry-run',
  ],
  buildInput({ options: o }) {
    const frame = requestedFrame(o)
    if (
      o.name === undefined &&
      frame === undefined &&
      o.grow === undefined &&
      o.color === undefined
    ) {
      usage('Supply --name, --color, --x/--y/--width/--height or --grow to update the space')
    }
    if (o.grow !== undefined && (frame !== undefined || !(Number(o.grow) > 0))) {
      usage(
        '--grow takes a positive number and cannot be combined with --x, --y, --width, --height or --frame',
      )
    }
    if (o.name !== undefined && (typeof o.name !== 'string' || !o.name.trim())) {
      usage('--name must not be blank')
    }
    return {
      spaceId: o.space,
      ...(o.name !== undefined ? { name: o.name } : {}),
      ...(frame !== undefined ? { frame } : {}),
      ...(o.grow !== undefined ? { grow: o.grow } : {}),
      ...(o.color !== undefined ? { labelColor: o.color === 'none' ? null : o.color } : {}),
      ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
      ...(o['dry-run'] ? { dryRun: true } : {}),
    }
  },
  async execute(ctx) {
    const result = (await ctx.invoke('space.update', ctx.input)) as UpdateSpaceResult
    if (result.frameAdjusted) {
      ctx.io.stderr.write(
        `Notice: space frame adjusted; applied frame: ${JSON.stringify(result.appliedFrame)}.\n`,
      )
    }
    if (result.growLimitedBy?.length) {
      const sides = result.growLimitedBy
        .map(item => `${item.side} ${result.grown?.[item.side]} (${item.kind} "${item.name}")`)
        .join(', ')
      ctx.io.stderr.write(`Notice: --grow limited; grew ${sides}.\n`)
    }
    return result
  },
})
