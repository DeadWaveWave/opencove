import type {
  GetNodeResult,
  ManagedCanvasNodeKind,
} from '../../../shared/contracts/dto/nodeControl'
import { defineCommand, type CommandContext, type OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { kindWithArticle } from '../core/kindWording'
import { commandLine } from '../core/shellWord'
import {
  allowOverlapOption,
  colorOption,
  geometryOptions,
  labelColorInput,
  requestedFrame,
} from './nodeGeometry'
import { reportNodeFrame } from './nodeFrame'
import { nodeGetOutput } from './outputContracts'
import type { RenderSpec } from '../core/command'
import { data, stringOption } from './nodes'
import {
  bulkExitCode,
  bulkFilterOptions,
  bulkOutput,
  FILTER_KEYS_WITHOUT_TITLE,
  isBulk,
  namedKindError,
} from './bulkSelection'
import { executeBulkUpdate, validateBulkUpdate } from './nodeUpdateBulk'

/** Options every kind accepts, then the data options that belong to one kind (none: no data). */
const commonKeys = ['title', 'frame', 'x', 'y', 'width', 'height', 'color', 'allow-overlap']
const kindKeys: Record<ManagedCanvasNodeKind, string[]> = {
  note: ['text'],
  task: ['requirement', 'priority', 'status', 'tag', 'clear-tags'],
  website: ['url', 'pinned', 'session-mode', 'profile'],
  agent: [],
  terminal: [],
  document: [],
  folder: [],
}
const updatableKinds = Object.keys(kindKeys) as ManagedCanvasNodeKind[]
/** The options that change one node's content: its title and its kind's own options. */
export const nodeUpdateKeys = (kind: ManagedCanvasNodeKind) => ['title', ...kindKeys[kind]]

const bulkFilterKeys = [...FILTER_KEYS_WITHOUT_TITLE, 'dry-run']

const options: Record<string, OptionSpec> = {
  node: {
    ...stringOption('Node ID'),
    multiple: true,
    description: 'Target node; repeat for several (with --kind: only if it is that kind)',
    // --kind stays with a named node: there it asserts the kind instead of selecting by it.
    conflicts: FILTER_KEYS_WITHOUT_TITLE.filter(key => key !== 'kind'),
  },
  title: {
    ...stringOption('Title'),
    description: 'Set the title',
  },
  text: {
    ...stringOption('Note text'),
    fileVariant: true,
    description: 'Note text',
  },
  requirement: {
    ...stringOption('Requirement'),
    fileVariant: true,
    description: 'Task requirement',
  },
  priority: { ...stringOption('Priority'), description: 'Task priority' },
  status: { ...stringOption('Status'), description: 'Task status' },
  tag: {
    ...stringOption('Tag'),
    multiple: true,
    description: 'Replace all tags (repeatable)',
  },
  'clear-tags': { type: 'boolean', description: 'Remove all tags', conflicts: ['tag'] },
  url: { ...stringOption('URL'), description: 'Website address' },
  pinned: {
    type: 'boolean',
    description: 'Pin; --no-pinned unpins',
  },
  'session-mode': {
    ...stringOption('Session mode'),
    description: 'Browser session mode',
  },
  profile: { ...stringOption('Profile'), description: 'Browser profile' },
  frame: {
    type: 'json',
    valueName: 'json',
    description: 'x, y, width, height as JSON',
  },
  ...geometryOptions,
  color: colorOption,
  'allow-overlap': allowOverlapOption,
  ...bulkFilterOptions(updatableKinds, 'update', { title: false }),
  'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
}

/** Several targets or a filter take the bulk form and its per-target rows; --dry-run never decides. */
const bulkForm = (o: Record<string, unknown>) => isBulk(o, { title: false })

/** What the write replaced (only the changed fields, before the write), beside the node. */
const previousFields = [
  'previous',
  'previous.title',
  'previous.frame',
  'previous.labelColor',
  'previous.data',
  ...[
    'text',
    'requirement',
    'status',
    'priority',
    'tags',
    'linkedAgentNodeId',
    'url',
    'pinned',
  ].map(field => `previous.data.${field}`),
]
const nodeUpdateOutput: RenderSpec = {
  ...nodeGetOutput,
  fields: [...nodeGetOutput.fields!, ...previousFields],
  projectedEnvelopeFields: previousFields,
  examples: [
    '--fields previous',
    '{"previous":{"title":"Draft"},"node":{"id":"n","title":"Review"}}',
  ],
}

const bulkRender = bulkOutput(['previous'])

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
    key =>
      key !== 'node' &&
      given[key] !== undefined &&
      !allowed.has(key) &&
      !(bulkFilterKeys as string[]).includes(key),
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
  summary: 'Change a node: title, content, geometry or color',
  description:
    'Kinds: note --text; task --requirement --priority --status --tag --clear-tags; website --url --pinned --session-mode --profile. Several nodes: only --color, --width, --height, --pinned. Coordinates never change membership. Not for image, role or plugin nodes.',
  examples: [
    'opencove node update node-123 --title Review',
    'opencove node update Review --status doing --priority high',
    'opencove node update --node node-123 --node node-456 --color blue',
    'opencove node update --kind task --state done --color green --all --dry-run',
  ],
  connect: true,
  operation: 'node.update',
  serverValidation: true,
  options,
  render: nodeUpdateOutput,
  selectRender: ({ options: o }) => (bulkForm(o) ? bulkRender : nodeUpdateOutput),
  exitCode: bulkExitCode,
  // Frame combinations need no Worker: a bad one is a usage error (exit 2), not unreachable.
  // Options of another kind are refused in execute, once the node's kind is read.
  validateBeforeConnect: ({ options: o }, env) => {
    if (bulkForm(o)) {
      validateBulkUpdate(o, env)
      return
    }
    if (o.node === undefined) {
      usage(
        'Missing --node. Choose what to update: --node <selector> (repeatable), or --kind <kind> --all.',
        'Preview a filtered update with --dry-run.',
      )
    }
    requestedFrame(o)
  },
  async execute(ctx) {
    const o = ctx.options
    if (bulkForm(o)) {
      return executeBulkUpdate(ctx)
    }
    const nodeId = String([o.node].flat()[0])
    const { node } = (await ctx.invoke('node.get', { nodeId })) as GetNodeResult
    // The kind the caller named is checked here, and again by the Worker: the update carries the
    // kind that was read, and a node converted since then is refused in the write.
    const otherKind = namedKindError(o, node)
    if (otherKind) {
      throw otherKind
    }
    assertOptionsApply(node.kind, o, nodeId)
    const kind = node.kind as ManagedCanvasNodeKind
    const frame = requestedFrame(o)
    const input = {
      kind,
      nodeId,
      title: o.title,
      frame,
      ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
      ...(o['dry-run'] === true ? { dryRun: true } : {}),
      ...labelColorInput(o),
      ...(kindKeys[kind].length ? { data: data(kind, o, false) } : {}),
    }
    const result = await ctx.invoke('node.update', input)
    noteTaskStillHeld(ctx, result)
    return reportNodeFrame(result, ctx, kind)
  },
})

/**
 * "done" releases the task's agent in the same write; every other status leaves the link. When the
 * task is no longer "doing" and an agent still holds it (a review may come back to it), the caller
 * is told, and told what ends the link (who may is task release's own answer). An older Worker
 * leaves the link on "done" too, and is reported the same way.
 */
function noteTaskStillHeld(ctx: CommandContext, result: unknown): void {
  const { dryRun, node } = result as {
    dryRun?: boolean
    node?: { id?: string; title?: string; data?: { status?: unknown; linkedAgentNodeId?: unknown } }
  }
  const holder = node?.data?.linkedAgentNodeId
  const status = node?.data?.status
  if (
    ctx.options.status === undefined ||
    dryRun ||
    ctx.options['dry-run'] === true ||
    ctx.options.quiet === true ||
    typeof holder !== 'string' ||
    typeof status !== 'string' ||
    status === 'doing'
  ) {
    return
  }
  ctx.io.stderr.write(
    `${JSON.stringify(node?.title || node?.id)} is ${status} and agent ${holder} still holds it: the status changed, the link did not. To end the link: ${commandLine('opencove', 'task', 'release', '--task', String(node?.id), '--status', status)}\n`,
  )
}
