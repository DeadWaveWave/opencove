import type {
  GetNodeResult,
  ManagedCanvasNodeKind,
} from '../../../shared/contracts/dto/nodeControl'
import { defineCommand, type OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { kindWithArticle } from '../core/kindWording'
import {
  allowOverlapOption,
  colorOption,
  geometryOptions,
  labelColorInput,
  requestedFrame,
} from './nodeGeometry'
import { reportNodeFrame } from './nodeFrame'
import { nodeGetOutput } from './outputContracts'
import { data, stringOption } from './nodes'

/** Options every kind accepts, then the data options that belong to one kind (none: no data). */
const commonKeys = ['title', 'frame', 'x', 'y', 'width', 'height', 'color', 'allow-overlap']
const kindKeys: Record<ManagedCanvasNodeKind, string[]> = {
  note: ['text'],
  task: ['requirement', 'priority', 'status', 'tag', 'clear-tags'],
  website: ['url', 'pinned', 'session-mode', 'profile'],
  agent: [],
  terminal: [],
}
const updatableKinds = Object.keys(kindKeys) as ManagedCanvasNodeKind[]

const options: Record<string, OptionSpec> = {
  node: stringOption('Node ID', true),
  title: {
    ...stringOption('Title'),
    description: 'Set the node title (agent/terminal: a fixed window name)',
  },
  text: {
    ...stringOption('Note text'),
    fileVariant: true,
    description: 'Note: set the note contents',
  },
  requirement: {
    ...stringOption('Requirement'),
    fileVariant: true,
    description: 'Task: describe the requirement',
  },
  priority: { ...stringOption('Priority'), description: 'Task: set the priority' },
  status: { ...stringOption('Status'), description: 'Task: set the status' },
  tag: {
    ...stringOption('Tag'),
    multiple: true,
    description: 'Task: replace all tags; repeat for each tag in the new list',
  },
  'clear-tags': { type: 'boolean', description: 'Task: remove all tags', conflicts: ['tag'] },
  url: { ...stringOption('URL'), description: 'Website: set the address' },
  pinned: {
    type: 'string',
    valueName: 'true|false',
    choices: ['true', 'false'],
    description: 'Website: keep the website pinned',
  },
  'session-mode': {
    ...stringOption('Session mode'),
    description: 'Website: choose the browser session mode',
  },
  profile: { ...stringOption('Profile'), description: 'Website: select the browser profile' },
  frame: {
    type: 'json',
    valueName: 'json',
    description:
      'Set x, y, width and height as one JSON object; prefer --x, --y, --width and --height',
  },
  ...geometryOptions,
  color: colorOption,
  'allow-overlap': allowOverlapOption,
}

function optionList(keys: string[]) {
  return keys.map(key => `--${key}`).join(', ')
}

/** Reject options of other kinds before anything is written, naming the ones that apply. */
function assertOptionsApply(kind: string, given: Record<string, unknown>, nodeId: string) {
  if (!updatableKinds.includes(kind as ManagedCanvasNodeKind)) {
    throw new CliError(
      'node.unsupported_operation',
      1,
      `Node ${JSON.stringify(nodeId)} is ${kindWithArticle(kind)} node; node update supports ${updatableKinds.join(', ')} nodes. Nothing was changed.`,
    )
  }
  const allowed = new Set([...commonKeys, ...kindKeys[kind as ManagedCanvasNodeKind]])
  const foreign = Object.keys(options).filter(
    key => key !== 'node' && given[key] !== undefined && !allowed.has(key),
  )
  if (foreign.length) {
    usage(
      `${optionList(foreign)} ${foreign.length > 1 ? 'do' : 'does'} not apply to ${kindWithArticle(kind)} node. Nothing was changed.`,
      `Options for ${kind} nodes: ${optionList([...kindKeys[kind as ManagedCanvasNodeKind], ...commonKeys])}.`,
    )
  }
}

export const nodeUpdateCommand = defineCommand({
  path: ['node', 'update'],
  summary: 'Update any canvas node; its kind is read from the node',
  description:
    'Reads the node, then updates it with the options that apply to its kind; options of other kinds are refused before anything is written. Geometry never changes membership: coordinates whose Space growth would overlap a sibling Space are refused unless --allow-overlap; use "opencove node move" to change Space. "node update <kind>" keeps working.',
  examples: [
    'opencove node update --node node-123 --title "Review"',
    'opencove node update --node node-123 --x 200 --y 120 --width 360',
    'opencove node update --node node-123 --color green',
  ],
  connect: true,
  operation: 'node.update',
  serverValidation: true,
  options,
  render: nodeGetOutput,
  async execute(ctx) {
    const o = ctx.options
    const nodeId = String(o.node)
    const { node } = (await ctx.invoke('node.get', { nodeId })) as GetNodeResult
    assertOptionsApply(node.kind, o, nodeId)
    const kind = node.kind as ManagedCanvasNodeKind
    const frame = requestedFrame(o)
    const input = {
      kind,
      nodeId,
      title: o.title,
      frame,
      ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
      ...labelColorInput(o),
      ...(kindKeys[kind].length ? { data: data(kind, o, false) } : {}),
    }
    const result = await ctx.invoke('node.update', input)
    return reportNodeFrame(result, ctx, kind)
  },
})
