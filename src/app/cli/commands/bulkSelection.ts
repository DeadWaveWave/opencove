import type {
  CanvasNodeSummaryDto,
  GetNodeResult,
  ListNodesResult,
} from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext, OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { spawnedByOption } from '../core/nodeLineage'
import { shellWord } from '../core/shellWord'
import {
  filterByState,
  NODE_STATES_BY_KIND,
  stateOptionDescription,
  validateStateFilter,
} from './nodeState'
import { filterByTitle, nodeListScope, titleFilterOption, type ScopedEnvelope } from './listScope'

/**
 * One way to name a set of nodes on every bulk verb: repeated --node, or a filter (--kind,
 * --state, --title, --spawned-by) confirmed with --all, scoped like the lists.
 */

export const FILTER_KEYS = ['kind', 'state', 'all', 'title', 'spawned-by', 'root-canvas'] as const

export interface BulkSelection extends ScopedEnvelope {
  ids: string[]
  nodes: CanvasNodeSummaryDto[]
  revision?: number
}

/** Filter keys of a verb whose own --title sets a title instead of filtering by it. */
export const FILTER_KEYS_WITHOUT_TITLE = FILTER_KEYS.filter(key => key !== 'title')

export function bulkFilterOptions(
  kinds: readonly string[],
  verb: string,
  { title = true, rootCanvas = true }: { title?: boolean; rootCanvas?: boolean } = {},
): Partial<Record<(typeof FILTER_KEYS)[number], OptionSpec>> {
  return {
    kind: {
      type: 'string',
      valueName: 'kind',
      choices: kinds,
      description: `${verb[0].toUpperCase()}${verb.slice(1)} nodes of this kind (filter form; needs --all)`,
    },
    state: { type: 'string', valueName: 'state', description: stateOptionDescription },
    ...(title ? { title: titleFilterOption } : {}),
    'spawned-by': {
      ...spawnedByOption,
      description: 'Only nodes this node created directly',
    },
    ...(rootCanvas
      ? {
          'root-canvas': {
            type: 'boolean' as const,
            description: 'Only the root canvas, outside every Space',
            conflicts: ['space'],
          },
        }
      : {}),
    all: {
      type: 'boolean',
      description: 'Apply to every node that matches the filters and the scope',
    },
  }
}

export function usesFilter(o: Record<string, unknown>, { title = true } = {}): boolean {
  return o.kind !== undefined || (title && o.title !== undefined) || o['spawned-by'] !== undefined
}

/** The filter words the caller gave, re-spelled for a `next` command. */
function filterWords(o: Record<string, unknown>, impliedKind?: string): string[] {
  return [
    o.kind !== undefined && !impliedKind ? `--kind ${String(o.kind)}` : '',
    o.state !== undefined ? `--state ${String(o.state)}` : '',
    ...[o.title ?? []].flat().map(title => `--title ${JSON.stringify(String(title))}`),
    o['spawned-by'] !== undefined ? `--spawned-by ${String(o['spawned-by'])}` : '',
  ].filter(Boolean)
}

/**
 * Before connecting: a filter needs a valid state and --all; without --all the answer is the
 * same command as a dry run. `rest` re-spells the caller's other options for that command.
 */
export function validateBulkFilter(
  o: Record<string, unknown>,
  command: string,
  rest: string[] = [],
  impliedKind?: string,
): void {
  validateStateFilter(impliedKind ?? o.kind, o.state)
  if (!o.all) {
    usage(
      `${o.kind !== undefined && !impliedKind ? '--kind' : 'A filter'} selects every matching node: add --all to confirm.`,
      'Preview it first with --dry-run.',
      [
        [`opencove ${command}`, ...filterWords(o, impliedKind), ...rest, '--all --dry-run'].join(
          ' ',
        ),
      ],
    )
  }
}

/** Verbs of one kind (agent stop, terminal stop): any filter word, or --all alone, is the filter form. */
export function usesKindFilter(o: Record<string, unknown>): boolean {
  return ['state', 'title', 'spawned-by', 'root-canvas', 'all'].some(key => o[key] !== undefined)
}

export function kindFilterOptions(
  kind: keyof typeof NODE_STATES_BY_KIND,
): Record<string, OptionSpec> {
  return {
    state: {
      type: 'string',
      valueName: 'state',
      description: `Only ${kind}s in this state: ${NODE_STATES_BY_KIND[kind].join('|')}`,
    },
    title: { ...titleFilterOption, description: 'Only these exact titles (repeatable)' },
    'spawned-by': { ...spawnedByOption, description: 'Only ones this node created' },
    'root-canvas': { type: 'boolean', description: 'Only the root canvas', conflicts: ['space'] },
    all: { type: 'boolean', description: 'Confirm: every match in scope' },
  }
}

/** Re-spell a string option for a `next` command. */
export function optionWords(o: Record<string, unknown>, keys: string[]): string[] {
  return keys.flatMap(key =>
    o[key] === undefined
      ? []
      : o[key] === true
        ? [`--${key}`]
        : o[key] === false
          ? [`--no-${key}`]
          : [o[key]].flat().map(value => `--${key} ${shellWord(String(value))}`),
  )
}

/** Where the filter form looks: an explicit Space or project, else the caller's own Space. */
async function filterTarget(
  ctx: CommandContext,
  verbNoun: string,
  rootCanvas: boolean,
): Promise<Record<string, unknown>> {
  const o = ctx.options
  if (o.space !== undefined) {
    return { space: { kind: 'spaceId', spaceId: o.space } }
  }
  if (o.project !== undefined) {
    return { projectId: o.project }
  }
  if (ctx.io.env.OPENCOVE_ENV !== '1') {
    usage(
      `A filtered ${verbNoun} needs a scope: add --space <selector> or --project <selector>.`,
      'Inside OpenCove it defaults to your own Space.',
    )
  }
  if (rootCanvas) {
    return { projectId: await ctx.self('project') }
  }
  const { node } = (await ctx.invoke('node.get', {
    nodeId: await ctx.self('node'),
  })) as GetNodeResult
  // A caller outside every Space gets the project.
  return node.spaceId
    ? { space: { kind: 'spaceId', spaceId: node.spaceId } }
    : { projectId: node.projectId }
}

/** The nodes a filter selects in scope, plus the scope envelope and the revision read at. */
export async function selectFiltered(
  ctx: CommandContext,
  verbNoun: string,
  { rootCanvasScope = true, kind }: { rootCanvasScope?: boolean; kind?: string } = {},
): Promise<BulkSelection> {
  const o = ctx.options
  const rootCanvas = rootCanvasScope && o['root-canvas'] === true
  const query = {
    kind: kind ?? o.kind,
    ...(o['spawned-by'] !== undefined ? { spawnedByNodeId: o['spawned-by'] } : {}),
  }
  const listed = (await ctx.invoke('node.list', {
    ...query,
    ...(await filterTarget(ctx, verbNoun, rootCanvas)),
  })) as ListNodesResult
  const keep = (nodes: CanvasNodeSummaryDto[]) =>
    filterByTitle(filterByState(nodes, o.state), o.title)
  const nodes = keep(rootCanvas ? listed.nodes.filter(node => node.spaceId === null) : listed.nodes)
  const scoped = await nodeListScope(ctx, listed, nodes, { ...query, rootCanvas }, keep)
  return {
    ids: nodes.map(node => node.id),
    nodes,
    ...scoped,
    ...(listed.revision !== undefined ? { revision: listed.revision } : {}),
  }
}

/** Nodes the caller's creation tree created, walking recorded parents up to the caller. */
export async function createdByCaller(ctx: CommandContext, projectId: string | null) {
  const me = ctx.io.env.OPENCOVE_ENV === '1' ? await ctx.self('node') : (await ctx.whoami()).nodeId
  if (!me) {
    return () => false
  }
  const listed = (await ctx.invoke('node.list', {
    ...(projectId ? { projectId } : {}),
  })) as ListNodesResult
  const parent = new Map(listed.nodes.map(node => [node.id, node.spawnedBy ?? null]))
  return (id: string) => {
    const seen = new Set<string>()
    for (let at = parent.get(id) ?? null; at && !seen.has(at); at = parent.get(at) ?? null) {
      if (at === me) {
        return true
      }
      seen.add(at)
    }
    return false
  }
}

export interface BulkRow {
  target: string
  ok: boolean
  changed: boolean
  node?: { id: string; kind: string; title: string }
  error?: { code: string; message: string }
  [field: string]: unknown
}

export interface BulkResult extends Partial<ScopedEnvelope> {
  changed: number
  failed: number
  dryRun: boolean
  revision?: number
  results: BulkRow[]
  warnings: string[]
}

/** A per-target refusal becomes a failed row; losing the Worker still fails the command. */
export function rowError(error: unknown): { code: string; message: string } {
  if (error instanceof CliError && [1, 2, 6].includes(error.exitCode)) {
    return { code: error.code, message: error.message }
  }
  throw error
}

/** Rows plus the envelope every bulk verb returns; exit 1 when any target failed. */
export function bulkResult(
  rows: BulkRow[],
  options: { dryRun: boolean; revision?: number; warnings?: string[]; selection?: BulkSelection },
): BulkResult {
  const { selection } = options
  const revision = options.revision ?? selection?.revision
  return {
    changed: rows.filter(row => row.changed).length,
    failed: rows.filter(row => !row.ok).length,
    dryRun: options.dryRun,
    ...(revision !== undefined ? { revision } : {}),
    ...(selection ? { scope: selection.scope, elsewhere: selection.elsewhere } : {}),
    results: rows,
    warnings: [...new Set(options.warnings ?? [])],
  }
}

export const bulkExitCode = (result: unknown): number =>
  ((result as Partial<BulkResult> | null)?.failed ?? 0) > 0 ? 1 : 0

export function bulkOutput(extraRowFields: string[] = []) {
  return declaredOutput(
    [
      'changed',
      'failed',
      'dryRun',
      'revision',
      'scope',
      'scope.project',
      'scope.space',
      'scope.rootCanvas',
      'elsewhere',
      'results',
      'results.target',
      'results.ok',
      'results.changed',
      'results.node',
      'results.node.id',
      'results.node.kind',
      'results.node.title',
      'results.error',
      ...extraRowFields.map(field => `results.${field}`),
      'warnings',
    ],
    {
      changed: 1,
      failed: 0,
      dryRun: false,
      revision: 8,
      results: [
        {
          target: 'node-123',
          ok: true,
          changed: true,
          node: { id: 'node-123', kind: 'note', title: 'Review' },
        },
      ],
      warnings: [],
    },
  )
}

/** Several explicit targets or a filter: the bulk form of a verb. */
export function isBulk(o: Record<string, unknown>, filter: { title?: boolean } = {}): boolean {
  return usesFilter(o, filter) || [o.node ?? []].flat().length > 1
}

/** The selected node IDs: the filter's matches in scope, or the explicit --node values. */
export async function selectTargets(
  ctx: CommandContext,
  verbNoun: string,
  filter: { rootCanvasScope?: boolean; kind?: string } = {},
): Promise<{ ids: string[]; selection?: BulkSelection }> {
  if (ctx.options.node !== undefined) {
    return { ids: [...new Set([ctx.options.node].flat().map(String))] }
  }
  const selection = await selectFiltered(ctx, verbNoun, filter)
  return { ids: selection.ids, selection }
}
