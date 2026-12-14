import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { defineCommand, type Command, type CommandArgs, type OptionSpec } from '../core/command'
import { wrongKindError } from '../core/wrongKind'
import { nodeCommands } from './nodes'
import { nodeTextField } from './outputContracts'
import { nodeUpdateCommand, nodeUpdateKeys } from './nodeUpdate'

/**
 * The kind nouns' read and write verbs ("task get", "note update", "task done"): each is the
 * generic node verb with the kind fixed, built here from that verb's own declaration, so the
 * options, validation and result can never drift from "node get" / "node update".
 */
export type ContentKind = 'note' | 'task' | 'website'

const nodeGetCommand = nodeCommands.find(command => command.path.join(' ') === 'node get')!

/** A node of another kind than the noun names: refused like a kind-restricted selector. */
function assertKind(node: GetNodeResult['node'], kind: ContentKind, writes: boolean) {
  if (node.kind === kind) {
    return
  }
  throw wrongKindError({
    name: node.title || node.id,
    wanted: kind,
    nodes: [node],
    projectId: node.projectId,
    writes,
  })
}

/** The node verb's options under the kind noun: "Task: set the priority" reads "Set the priority". */
function pick(options: Record<string, OptionSpec>, keys: readonly string[]) {
  return Object.fromEntries(
    keys.map(key => {
      const description = key === 'title' ? 'Set the title' : options[key].description
      return [
        key,
        {
          ...options[key],
          description: description.replace(/^\w+: (\w)/, (_, c: string) => c.toUpperCase()),
        },
      ]
    }),
  )
}

/** Lookup scope exactly as the node verb declares it; defineCommand would default --project. */
function scopeOptions(options: Record<string, OptionSpec>) {
  return {
    space: options.space,
    project: { ...options.project, defaultSelf: options.project.defaultSelf ?? false },
  }
}

interface KindVerbHelp {
  summary: string
  description: string
  examples: string[]
  /** Also take node update's --color (the label color), through the same write. */
  color?: true
}

/** `<kind> get`: node get restricted to one kind, with the same input and result. */
export function kindGetCommand(kind: ContentKind, text: KindVerbHelp): Command {
  const options = nodeGetCommand.options!
  return defineCommand({
    ...nodeGetCommand,
    path: [kind, 'get'],
    ...text,
    // A kind without a text (a website) refuses -o text before connecting.
    render: {
      ...nodeGetCommand.render,
      text: Object.hasOwn(nodeTextField, kind) ? nodeGetCommand.render?.text : undefined,
    },
    options: {
      node: { ...options.node, description: `Target ${kind} (or the first word)` },
      ...scopeOptions(options),
    },
    async execute(ctx) {
      const result = (await ctx.invoke('node.get', ctx.input)) as GetNodeResult
      assertKind(result.node, kind, false)
      return result
    },
  })
}

/** One target, as node update parses it: --node is repeatable there, single here. */
const asNodeUpdate = (o: Record<string, unknown>, fixed: Record<string, unknown> = {}) => ({
  ...o,
  ...fixed,
  ...(o.node !== undefined ? { node: [o.node].flat() } : {}),
})

/**
 * `<kind> update` (and `task done`, which fixes --status): node update for one node of this
 * kind, with node update's own options for that kind, its validation, result and --dry-run.
 */
export function kindUpdateCommand(
  kind: ContentKind,
  text: KindVerbHelp & { path?: string[]; fixed?: Record<string, unknown> },
): Command {
  const { path = [kind, 'update'], fixed, color, ...help } = text
  const source = nodeUpdateCommand.options!
  // A verb that fixes the change (task done) takes only the target, the scope and --dry-run.
  const keys = fixed ? [] : nodeUpdateKeys(kind)
  const args = (a: CommandArgs): CommandArgs => ({ ...a, options: asNodeUpdate(a.options, fixed) })
  return defineCommand({
    ...nodeUpdateCommand,
    path,
    // `task done` is an update: its dry run says so, as node update's does.
    dryRunVerb: 'update',
    ...help,
    options: {
      node: {
        ...source.node,
        multiple: undefined,
        conflicts: undefined,
        required: true,
        description: `Target ${kind} (or the first word)`,
      },
      ...pick(source, keys),
      ...(color ? { color: { ...source.color, description: 'Label color' } } : {}),
      'dry-run': source['dry-run'],
      ...scopeOptions(source),
    },
    validateBeforeConnect: (a, env) => nodeUpdateCommand.validateBeforeConnect?.(args(a), env),
    selectRender: a => nodeUpdateCommand.selectRender!(args(a)),
    async execute(ctx) {
      const nodeId = String(ctx.options.node)
      const { node } = (await ctx.invoke('node.get', { nodeId })) as GetNodeResult
      assertKind(node, kind, true)
      return nodeUpdateCommand.execute!({ ...ctx, ...args(ctx) })
    },
  })
}
