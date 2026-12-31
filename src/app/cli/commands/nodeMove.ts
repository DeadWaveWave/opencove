import { defineCommand } from '../core/command'
import { commandLine } from '../core/shellWord'
import { usage } from '../core/errors'
import { optionWord } from '../core/wordEdits'
import { declaredOutput } from './declaredOutput'
import { allowOverlapOption } from './nodeGeometry'
import {
  assertNamedKinds,
  bulkFilterOptions,
  elsewhereNext,
  selectionExpectations,
  FILTER_KEYS,
  optionWords,
  selectTargets,
  usesFilter,
  validateBulkFilter,
} from './bulkSelection'

const MOVABLE_KINDS = [
  'note',
  'task',
  'website',
  'agent',
  'terminal',
  'plugin',
  'document',
  'folder',
  'image',
  'role',
] as const
const MOVE_MAX_TARGETS = 50

export const nodeMoveOutput = declaredOutput(
  [
    'changed',
    'dryRun',
    'revision',
    'projectId',
    'spaceId',
    'nodes',
    'nodes.id',
    'nodes.kind',
    'nodes.title',
    'nodes.fromSpaceId',
    'nodes.spaceId',
    'nodes.frame',
    'nodes.changed',
    'spaces',
    'pushed',
    'scope',
    'scope.project',
    'scope.space',
    'elsewhere',
    'warnings',
    'next',
  ],
  {
    changed: true,
    revision: 8,
    spaceId: 'space-456',
    nodes: [{ id: 'node-123', fromSpaceId: 'space-123', spaceId: 'space-456', changed: true }],
    warnings: [],
  },
)

export const nodeMoveCommand = defineCommand({
  path: ['node', 'move'],
  summary: 'Move nodes into another Space or onto the root canvas',
  description:
    'The only way to change which Space a node belongs to; at most 50 nodes, in one write, inside one project. Running agents and terminals keep running. Without --x/--y each node gets a free slot and a group keeps its offsets; the destination Space grows to fit, the old one never shrinks.',
  examples: [
    'opencove node move Progress --to Review',
    'opencove node move --node node-123 --node node-456 --to Review',
    'opencove node move --kind note --all --to Review --dry-run',
    'opencove node move --node node-123 --root-canvas --near @self',
  ],
  connect: true,
  operation: 'node.move',
  requireOperationDiscovery: true,
  // Targets of the filter form are known only after listing; execute sends the request.
  serverValidation: true,
  render: nodeMoveOutput,
  options: {
    node: {
      type: 'string',
      valueName: 'selector',
      multiple: true,
      description: 'Node to move; repeat for up to 50 (with --kind: only if it is that kind)',
      // --root-canvas is this command's destination, so it goes with a named node; --kind stays
      // with one too, where it asserts the kind instead of selecting by it.
      conflicts: FILTER_KEYS.filter(key => key !== 'root-canvas' && key !== 'kind'),
    },
    ...bulkFilterOptions(MOVABLE_KINDS, 'move', { rootCanvas: false }),
    to: {
      type: 'string',
      valueName: 'selector',
      selector: 'space',
      defaultSelf: false,
      description: 'Destination Space',
      conflicts: ['root-canvas'],
    },
    'root-canvas': {
      type: 'boolean',
      description: 'Destination: the root canvas, outside every Space',
    },
    near: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      description: 'Place beside this node (in its container unless --to)',
    },
    x: { type: 'number', valueName: 'n', description: "Canvas x of the group's top-left corner" },
    y: { type: 'number', valueName: 'n', description: "Canvas y of the group's top-left corner" },
    'allow-overlap': allowOverlapOption,
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
  },
  validateBeforeConnect: ({ options: o }) => {
    if (o.node === undefined && !usesFilter(o)) {
      usage(
        'Choose what to move: --node <selector> (repeatable), or --kind <kind> --all.',
        'Preview a filtered move with --dry-run.',
      )
    }
  },
  buildInput: ({ options: o }, env) => {
    if ((o.x === undefined) !== (o.y === undefined)) {
      usage('Use --x and --y together.', 'Omit both to let OpenCove find a free slot.')
    }
    if (o.x !== undefined && o.near !== undefined) {
      usage('Use either --near or --x/--y, not both.')
    }
    const scope = o.space ?? o['space-name']
    if (o.to === undefined && !o['root-canvas'] && o.near === undefined && scope !== undefined) {
      // A usability study: agents read --space as the destination. Answer with their own words.
      // The project stays: without it the node would be looked up in the caller's own project.
      const nodes = optionWords(o, [
        'project',
        'node',
        'kind',
        'state',
        'title',
        'spawned-by',
        'all',
      ])
      const rest = optionWords(o, ['x', 'y', 'allow-overlap'])
      // Without --space the nodes are looked up somewhere else than the caller wrote, so the
      // corrected command is a preview: it shows which nodes would move before any does.
      usage(
        '--space only narrows where the node is looked up; to move it there use --to. Nothing was changed.',
        'The next command previews that move: it looks the node up without --space.',
        [
          commandLine(
            'opencove',
            'node',
            'move',
            ...nodes,
            ...optionWord('to', String(scope)),
            ...rest,
            '--dry-run',
          ),
        ],
      )
    }
    if (o.to === undefined && !o['root-canvas'] && o.near === undefined) {
      usage('Missing destination: add --to <space>, --root-canvas, or --near <node>.', undefined, [
        'opencove space list',
      ])
    }
    if (o.node === undefined) {
      // --root-canvas is this command's destination: the filter's own words leave it out.
      validateBulkFilter(
        o,
        env,
        'node move',
        optionWords(o, ['to', 'root-canvas', 'near', 'x', 'y', 'allow-overlap']),
        undefined,
        { rootCanvasScope: false },
      )
    }
    return {
      nodeIds: o.node === undefined ? [] : [o.node].flat(),
      ...(o.to !== undefined
        ? { to: { kind: 'space', spaceId: o.to } }
        : o['root-canvas']
          ? { to: { kind: 'root' } }
          : {}),
      ...(o.near !== undefined
        ? { placement: { kind: 'near', nodeId: o.near } }
        : o.x !== undefined
          ? { placement: { kind: 'at', x: o.x, y: o.y } }
          : {}),
      ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
      ...(o['dry-run'] ? { dryRun: true } : {}),
    }
  },
  async execute(ctx) {
    const input = ctx.input as Record<string, unknown>
    if (ctx.options.node !== undefined) {
      await assertNamedKinds(ctx, [ctx.options.node].flat().map(String))
      // The kinds the caller named go with the write: the Worker moves only nodes that still are.
      return await ctx.invoke('node.move', {
        ...input,
        ...(await selectionExpectations(ctx, 'node.move')),
      })
    }
    const { ids, selection } = await selectTargets(ctx, 'move', { rootCanvasScope: false })
    const { scope, elsewhere } = selection!
    if (!ids.length) {
      return {
        changed: false,
        revision: selection!.revision,
        nodes: [],
        scope,
        elsewhere,
        warnings: [],
        ...elsewhereNext(ctx, selection!, { rootCanvasScope: false }),
      }
    }
    if (ids.length > MOVE_MAX_TARGETS) {
      usage(
        `The filter matches ${ids.length} nodes; node move takes up to ${MOVE_MAX_TARGETS} in one write. Nothing was changed.`,
        'Narrow the filter with --state, --title or --spawned-by, or move them in groups with --node.',
      )
    }
    // What the caller selected with goes with the write: the Worker moves only nodes that still
    // match it (kind, Space, state, title), or nothing.
    const moved = (await ctx.invoke('node.move', {
      ...input,
      nodeIds: ids,
      ...(await selectionExpectations(ctx, 'node.move', selection)),
    })) as object
    return {
      ...moved,
      scope,
      elsewhere,
      ...elsewhereNext(ctx, selection!, { rootCanvasScope: false }),
    }
  },
})
