import type { SpaceGrowLimit, UpdateSpaceResult } from '../../../shared/contracts/dto/spaceUpdate'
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
      'limitedBy',
      'ancestorsGrown',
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
    const grow = dryRun ? null : growClause(result, false)
    if (grow) {
      ctx.io.stderr.write(
        `Notice: ${grow.text}.${grow.noRoom && !result.changed ? ' Nothing was changed.' : ''}\n`,
      )
    }
    return result
  },
  // A dry run's grow is said in its one "Dry run: …" sentence.
  dryRunClause: value => growClause(value as UpdateSpaceResult, true)?.text,
})

const SIDES = ['left', 'top', 'right', 'bottom'] as const

function limitReason(by: SpaceGrowLimit['by']): string {
  const near = (item: Exclude<SpaceGrowLimit['by'], { kind: 'parent' }>) =>
    `${item.kind === 'space' ? 'Space' : 'node'} ${JSON.stringify(item.name)} is ${item.distance} away`
  return by.kind === 'parent'
    ? `parent ${JSON.stringify(by.name)} cannot grow: ${near(by.by)}`
    : near(by)
}

/**
 * What a grow did, as one clause: the sides that grew fully first, then each limited side with
 * what stopped it, then the ancestors that grew along. Null when the result says it all: a full
 * grow that moved no ancestor.
 */
function growClause(
  result: UpdateSpaceResult,
  dryRun: boolean,
): { text: string; noRoom: boolean } | null {
  const limits = result.limitedBy ?? []
  const along = (result.ancestorsGrown ?? []).map(row => `Space ${JSON.stringify(row.name)}`)
  const alongText = along.length
    ? `${along.join(', ')} ${dryRun ? 'would grow' : 'grew'} along`
    : ''
  if (!result.grown) {
    return alongText ? { text: alongText, noRoom: false } : null
  }
  if (limits.length === 0 && !alongText) {
    return null
  }
  const grown = result.grown
  const limited = new Set(limits.map(item => item.side))
  const full = SIDES.filter(side => !limited.has(side)).map(side => `${side} ${grown[side]}`)
  const short = limits.map(
    item => `${item.side} ${item.got} of ${item.wanted} (${limitReason(item.by)})`,
  )
  const sides = [full.join(', '), short.join(', '), alongText].filter(Boolean).join('; ')
  const noRoom = SIDES.every(side => grown[side] === 0)
  return noRoom
    ? { text: `--grow ${dryRun ? 'would find' : 'found'} no room: ${sides}`, noRoom }
    : { text: `${dryRun ? 'would grow' : 'grew'} ${sides}`, noRoom }
}
