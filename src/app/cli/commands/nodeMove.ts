import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { allowOverlapOption } from './nodeGeometry'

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
    'warnings',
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
    "Changes which Space the nodes belong to, inside one project, in one write; running agents and terminals keep running. Without a position each node gets a free slot. --near places the group beside a node, in that node's container unless --to is given. --x/--y place the group's top-left corner inside the destination (with --root-canvas: outside every Space). Groups keep their relative offsets. The destination grows to fit; the old Space never shrinks. Already there: changed is false.",
  examples: [
    'opencove node move --node node-123 --to "Review"',
    'opencove node move --node node-123 --node node-456 --near node-789',
    'opencove node move --node node-123 --root-canvas --x 2400 --y 0 --dry-run',
  ],
  connect: true,
  operation: 'node.move',
  requireOperationDiscovery: true,
  render: nodeMoveOutput,
  options: {
    node: {
      type: 'string',
      valueName: 'selector',
      multiple: true,
      required: true,
      description: 'Select a node to move; repeat for several (up to 50)',
    },
    to: {
      type: 'string',
      valueName: 'selector',
      selector: 'space',
      defaultSelf: false,
      description: 'Move into this Space',
      conflicts: ['root-canvas'],
    },
    'root-canvas': {
      type: 'boolean',
      description: "Move onto the project's root canvas, outside every Space",
    },
    near: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      description: 'Place beside this node, in its container unless --to is given',
    },
    x: { type: 'number', valueName: 'n', description: "Canvas x of the group's top-left corner" },
    y: { type: 'number', valueName: 'n', description: "Canvas y of the group's top-left corner" },
    'allow-overlap': allowOverlapOption,
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
  },
  buildInput: ({ options: o }) => {
    if ((o.x === undefined) !== (o.y === undefined)) {
      usage('Use --x and --y together.', 'Omit both to let OpenCove find a free slot.')
    }
    if (o.x !== undefined && o.near !== undefined) {
      usage('Use either --near or --x/--y, not both.')
    }
    if (o.to === undefined && !o['root-canvas'] && o.near === undefined) {
      usage(
        'Missing destination: add --to <space>, --root-canvas, or --near <node>.',
        'Run "opencove space list" to find Spaces.',
      )
    }
    return {
      nodeIds: [o.node].flat(),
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
})
