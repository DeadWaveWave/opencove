import type { UpdateSpaceResult } from '../../../shared/contracts/dto/spaceUpdate'
import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { LABEL_COLORS } from '../../../shared/types/labelColor'

const frameFields = ['x', 'y', 'width', 'height'] as const

export const spaceUpdateCommand = defineCommand({
  path: ['space', 'update'],
  summary: 'Rename a space, recolor it or adjust its boundary',
  usage: '--space <selector> [--name <text>] [--color <label|none>] [--frame <json>]',
  description:
    'Rename a space or change its canvas boundary without moving any member node or child space. Names follow the same rules as space create. Supply at least one of --name, --color and --frame. --color sets the label color; none clears it. The requested boundary expands as needed to contain the fixed contents with padding; requested x and y may also be adjusted. Ancestors grow when necessary. appliedFrame and frameAdjusted report changes to requested frame values. To move a space together with its contents, use opencove space move. Directory and worktree bindings are preserved.',
  connect: true,
  operation: 'space.update',
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      required: true,
      defaultSelf: false,
      description: 'Select the space to rename or arrange',
    },
    name: {
      type: 'string',
      valueName: 'text',
      description: 'Set a nonblank name; surrounding whitespace is removed',
    },
    color: {
      type: 'string',
      valueName: 'label|none',
      choices: [...LABEL_COLORS, 'none'],
      description: 'Set the label color, or none to clear it',
    },
    frame: {
      type: 'json',
      valueName: 'json',
      description:
        'Set boundary x, y, width or height; dimensions must be positive and contents stay in place',
    },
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
    ],
    { id: 'space-123' },
  ),
  examples: [
    'opencove space update --space @self --name "Review"',
    'opencove space update --space "Review" --frame \'{"width":1200,"height":800}\'',
    'opencove space update --space space-123 --frame \'{"x":100,"y":200}\'',
    'opencove space update --space "Review" --color green',
  ],
  buildInput({ options: o }) {
    if (o.name === undefined && o.frame === undefined && o.color === undefined) {
      usage('Supply --name, --color or --frame to update the space')
    }
    if (o.name !== undefined && (typeof o.name !== 'string' || !o.name.trim())) {
      usage('--name must not be blank')
    }
    return {
      spaceId: o.space,
      ...(o.name !== undefined ? { name: o.name } : {}),
      ...(o.frame !== undefined ? { frame: o.frame } : {}),
      ...(o.color !== undefined ? { labelColor: o.color === 'none' ? null : o.color } : {}),
    }
  },
  async execute(ctx) {
    const result = (await ctx.invoke('space.update', ctx.input)) as UpdateSpaceResult
    if (result.frameAdjusted) {
      ctx.io.stderr.write(
        `Notice: space frame adjusted; applied frame: ${JSON.stringify(result.appliedFrame)}.\n`,
      )
    }
    return result
  },
})
