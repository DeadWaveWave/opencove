import type {
  CanvasNodeDetailDto,
  GetNodeResult,
  ManagedCanvasNodeKind,
} from '../../../shared/contracts/dto/nodeControl'
import { defineCommand, type Command, type CommandContext } from '../core/command'
import { CliError } from '../core/errors'
import { shellWord } from '../core/shellWord'
import { mutateNode } from './nodeMutation'
import { nodeCreateFilesystemCommands } from './nodeCreateFilesystem'
import { nodeCommands, stringOption } from './nodes'

type CopiedKind = Extract<
  ManagedCanvasNodeKind,
  'note' | 'task' | 'website' | 'document' | 'folder'
>

/**
 * What a copy carries per kind, as the options and words `node create <kind>` takes: the content
 * a person sees, never runtime state (a task starts as todo with no agent; a website without its
 * session or history).
 */
const COPIED: Record<
  CopiedKind,
  (data: Record<string, unknown>) => { options?: Record<string, unknown>; path?: unknown }
> = {
  note: data => ({ options: { text: data.text ?? '' } }),
  task: data => ({
    options: { requirement: data.requirement ?? '', priority: data.priority, tag: data.tags },
  }),
  website: data => ({ options: { url: data.url } }),
  document: data => ({ path: data.path }),
  folder: data => ({ path: data.path }),
}

/** Why each other kind is not copied, and what the caller can run instead. */
const REFUSED: Record<string, { message: string; next?: (node: CanvasNodeDetailDto) => string[] }> =
  {
    agent: { message: 'An agent window is not copied: its conversation stays with it.' },
    terminal: {
      message: 'A terminal window is not copied: start the same command next to it instead.',
      next: node => [
        node.terminal?.command
          ? `opencove terminal run ${shellWord(node.terminal.command)} --near ${shellWord(node.id)}`
          : `opencove node create terminal --near ${shellWord(node.id)}`,
      ],
    },
    image: { message: 'An image window is not copied.' },
    role: { message: 'A role window is not copied.' },
    plugin: { message: 'A plugin window is not copied.' },
  }

function refuse(node: CanvasNodeDetailDto): never {
  const refused = Object.hasOwn(REFUSED, node.kind) ? REFUSED[node.kind] : undefined
  throw new CliError(
    'node.unsupported_operation',
    2,
    `${refused?.message ?? `A ${node.kind} window is not copied.`} Nothing was changed.`,
    undefined,
    { nodeId: node.id, kind: node.kind },
    undefined,
    refused?.next?.(node),
  )
}

/** The `node create <kind>` command a copy goes through: its input building and its result. */
function createCommand(kind: CopiedKind): Command {
  const path = `node create ${kind}`
  return [...nodeCommands, ...nodeCreateFilesystemCommands].find(c => c.path.join(' ') === path)!
}

/**
 * Where the copy goes, as node create options: by default next to the source, in its own
 * container; --to places it in that Space automatically (--near optional); --root-canvas next to the
 * source (or --near) on the root canvas.
 */
function destination(ctx: CommandContext, source: CanvasNodeDetailDto) {
  const o = ctx.options
  const near = o.near ?? (o.to === undefined ? source.id : undefined)
  return {
    project: source.projectId,
    ...(o.to !== undefined ? { space: o.to } : {}),
    ...(o['root-canvas'] ? { 'root-canvas': true } : {}),
    ...(near !== undefined ? { near } : {}),
  }
}

async function copyNode(ctx: CommandContext) {
  const { node: source } = (await ctx.invoke('node.get', {
    nodeId: ctx.options.node,
  })) as GetNodeResult
  const kind = source.kind as CopiedKind
  if (!Object.hasOwn(COPIED, kind)) {
    refuse(source)
  }
  const copied = COPIED[kind](source.data as Record<string, unknown>)
  const create = createCommand(kind)
  const titled = create.options?.title !== undefined
  const options = {
    ...copied.options,
    ...destination(ctx, source),
    ...(titled ? { title: ctx.options.title ?? source.title } : {}),
  }
  const input = create.buildInput!({
    options,
    positionals: copied.path === undefined ? [] : [String(copied.path)],
  }) as { kind: string; title?: string; data?: unknown }
  const copiedFrom = { id: source.id, title: source.title }
  if (ctx.options['dry-run']) {
    return {
      changed: true,
      dryRun: true,
      node: { kind: input.kind, title: input.title ?? null, data: input.data },
      copiedFrom,
    }
  }
  const created = (await mutateNode({ ...ctx, options, input }, kind, true)) as {
    node: { id: string }
    warnings?: string[]
  }
  // The copy exists from here on: a failed color must not fail the command (a retry would copy
  // twice), so the result says the color is missing.
  const colored =
    source.labelColor === undefined ||
    (await ctx
      .invoke('node.update', {
        nodeId: created.node.id,
        labelColorOverride: source.labelColor,
      })
      .then(
        () => true,
        () => false,
      ))
  return {
    ...created,
    copiedFrom,
    ...(colored ? {} : { warnings: [...(created.warnings ?? []), 'label_color_not_copied'] }),
  }
}

export const nodeCopyCommand = defineCommand({
  path: ['node', 'copy'],
  summary: 'Copy a note, task, website, document or folder',
  description:
    'Same content and color, beside the source unless --to or --root-canvas; a task restarts as todo.',
  connect: true,
  mutation: true,
  quietIdPath: 'node.id',
  options: {
    node: stringOption('Node ID', true),
    // A single-target command's --space only scopes the --node lookup: the destination is --to.
    to: {
      type: 'string',
      selector: 'space',
      valueName: 'selector',
      description: 'Into this Space',
      defaultSelf: false,
    },
    'root-canvas': {
      type: 'boolean',
      description: 'Root canvas',
      conflicts: ['to'],
    },
    near: {
      type: 'string',
      selector: 'node',
      valueName: 'selector',
      description: 'Next to this node',
    },
    title: { type: 'string', valueName: 'text', description: 'New title' },
    'dry-run': { type: 'boolean', description: 'Report it; create nothing' },
  },
  buildInput: () => null,
  execute: copyNode,
  render: {
    itemKey: 'node',
    fields: [
      ...['changed', 'revision', 'dryRun', 'copiedFrom', 'copiedFrom.id', 'copiedFrom.title'],
      ...['id', 'kind', 'title', 'spaceId', 'frame', 'data'],
    ],
    projectedEnvelopeFields: [
      'changed',
      'revision',
      'dryRun',
      'copiedFrom',
      'copiedFrom.id',
      'copiedFrom.title',
    ],
    examples: ['--fields id', '{"changed":true,"node":{"id":"node-456"}}'],
  },
  examples: ['opencove node copy Progress --to Review --title "Progress 2"'],
})
