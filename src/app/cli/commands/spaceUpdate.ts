import type { UpdateSpaceResult } from '../../../shared/contracts/dto/spaceUpdate'
import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { frameNotice } from './nodeFrame'
import { allowOverlapOption, geometryOptions, requestedFrame } from './nodeGeometry'
import { LABEL_COLORS } from '../../../shared/types/labelColor'

const frameFields = ['x', 'y', 'width', 'height'] as const

export const spaceUpdateCommand = defineCommand({
  path: ['space', 'update'],
  summary: 'Rename, recolor or resize a Space without moving what is in it',
  usage:
    '--space <selector> [--name <text>] [--color <label|none>] [--x|--y|--width|--height <n> | --grow <n>] [--dry-run]',
  description:
    'Changes the frame without moving any member node or child space: it is kept around them (requested x and y may also be adjusted); it grows by itself to fit what moves in, as do its ancestors. Covering a node that is not a member is refused. --grow stops short of a sibling or a node (grow_limited). To move a space together with its contents, use opencove space move.',
  connect: true,
  operation: 'space.update',
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Space to change',
    },
    name: {
      type: 'string',
      valueName: 'text',
      description: 'New name',
    },
    color: {
      type: 'string',
      valueName: 'label|none',
      choices: [...LABEL_COLORS, 'none'],
      description: 'Label color, or none to clear it',
    },
    ...geometryOptions,
    frame: {
      type: 'json',
      valueName: 'json',
      description: '--x --y --width --height as one JSON object',
    },
    grow: {
      type: 'number',
      valueName: 'n',
      description: 'Move each side out by up to n canvas units',
    },
    'allow-overlap': allowOverlapOption,
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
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
    'opencove space update --space @self --name Review',
    'opencove space update --space Review --width 1200 --height 800',
    'opencove space update --space Review --grow 100 --dry-run',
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
    const dryRun = ctx.options['dry-run'] === true
    if (result.frameAdjusted) {
      ctx.io.stderr.write(frameNotice('space', result.appliedFrame, dryRun))
    }
    if (result.growLimitedBy?.length) {
      const sides = result.growLimitedBy
        .map(item => `${item.side} ${result.grown?.[item.side]} (${item.kind} "${item.name}")`)
        .join(', ')
      ctx.io.stderr.write(
        dryRun
          ? `Notice: dry run; --grow would be limited and would grow ${sides}. Nothing was changed.\n`
          : `Notice: --grow limited; grew ${sides}.\n`,
      )
    }
    return result
  },
})
