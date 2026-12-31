import type {
  CanvasNodeSummaryDto,
  GetNodeResult,
  ListNodesResult,
} from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext, OptionSpec } from '../core/command'
import { CliError, usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import { spawnedByOption } from '../core/nodeLineage'
import { commandLine } from '../core/shellWord'
import { kindWithArticle } from '../core/kindWording'
import { wrongKindError } from '../core/wrongKind'
import { workerReadsFields } from '../core/wireFeatures'
import { nodeTargetChangedPresentation } from '../../../shared/errors/nodeTargetChangedError'
import { optionWord, previewWords, setOption } from '../core/wordEdits'
import {
  filterByState,
  NODE_STATES_BY_KIND,
  stateOptionDescription,
  validateStateFilter,
} from './nodeState'
import {
  filterByTitle,
  isProjectScope,
  nodeListScope,
  projectSelector,
  titleFilterOption,
  type ScopedEnvelope,
} from './listScope'
import type { CliIo } from '../core/io'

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
      multiple: true,
      valueName: 'kind',
      targetKind: true,
      // "terminal,agent" is two kinds; each must be one this verb takes.
      normalize: value => kindList([value], kinds).join(','),
      description: `${verb[0].toUpperCase()}${verb.slice(1)} only these kinds (a,b; needs --all)`,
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
            description: 'Only nodes outside every Space',
            conflicts: ['space'],
          },
        }
      : {}),
    all: {
      type: 'boolean',
      description: 'Confirm a filter: every match in scope',
    },
  }
}

/** The kinds a --kind filter names, repeated or comma-separated, each one of `allowed`. */
function kindList(values: readonly unknown[], allowed?: readonly string[]): string[] {
  const kinds = [
    ...new Set(values.flatMap(value => String(value).split(',')).map(kind => kind.trim())),
  ].filter(Boolean)
  // An empty value (an unset shell variable, a lone comma) names no kind: never "every kind".
  if (!kinds.length) {
    usage(
      `--kind needs a kind${allowed ? `: ${allowed.join(', ')}` : ''}; it was empty. Nothing was changed.`,
    )
  }
  const unknown = allowed ? kinds.filter(kind => !allowed.includes(kind)) : []
  if (unknown.length) {
    usage(`--kind ${unknown.join(', ')} is not a kind this command takes: ${allowed!.join(', ')}.`)
  }
  return kinds
}

/** The kinds a filter's --kind selects; empty without --kind. */
function filterKinds(o: Record<string, unknown>): string[] {
  return o.kind === undefined ? [] : kindList([o.kind].flat())
}

/** Whether the caller selects by a filter. Beside --node, --kind only asserts what is named. */
export function usesFilter(o: Record<string, unknown>, { title = true } = {}): boolean {
  return (
    o.node === undefined &&
    (o.kind !== undefined || (title && o.title !== undefined) || o['spawned-by'] !== undefined)
  )
}

/** The precondition fields a write sends (NodeTargetExpectations on the wire). */
export interface SelectionExpectations {
  expectedKinds?: string[]
  expectedState?: string
  expectedTitles?: string[]
  expectedSpaceIds?: (string | null)[]
}

/**
 * What the caller selected with, as the write's own precondition: the Worker changes only nodes
 * that still match it when it commits, whatever happened since they were read. Named nodes
 * (--node) carry the kinds the caller named. A filter carries its kinds, --state and --title, and,
 * when it looked in one Space or on the root canvas (not the whole project), the Spaces its nodes
 * were in. `kind`: the kind a one-kind verb (agent stop, terminal stop) implies. `title: false`:
 * the verb's own --title is the new title, never a filter (node update).
 *
 * A Worker whose operation predates the precondition (`session.stopNode` up to 0.7.0) is sent the
 * write without it: the selection was checked when the nodes were read, which is all it ever had.
 */
export async function selectionExpectations(
  ctx: Pick<CommandContext, 'options' | 'invoke'>,
  operation: 'node.delete' | 'node.move' | 'node.update' | 'session.stopNode',
  selection?: Pick<BulkSelection, 'scope' | 'nodes'>,
  { kind, title = true }: { kind?: string; title?: boolean } = {},
): Promise<SelectionExpectations> {
  const o = ctx.options
  const kinds = kind ? [kind] : filterKinds(o)
  const expected: SelectionExpectations = {
    ...(kinds.length ? { expectedKinds: kinds } : {}),
    ...(selection ? filterExpectations(o, selection, title) : {}),
  }
  return (await workerReadsFields(ctx.invoke, operation, expected)) ? expected : {}
}

function filterExpectations(
  o: Record<string, unknown>,
  selection: Pick<BulkSelection, 'scope' | 'nodes'>,
  titleFilters: boolean,
): SelectionExpectations {
  // A project-wide filter selects wherever the nodes are: a node moved inside it still matches.
  const spaceIds = isProjectScope(selection.scope)
    ? []
    : [...new Set(selection.nodes.map(node => node.spaceId))]
  return {
    ...(o.state !== undefined ? { expectedState: String(o.state) } : {}),
    ...(titleFilters && o.title !== undefined
      ? { expectedTitles: [o.title].flat().map(String) }
      : {}),
    ...(spaceIds.length ? { expectedSpaceIds: spaceIds } : {}),
  }
}

/** Where the caller said to look, in their own words: kept in every `next` command. */
const SCOPE_KEYS = ['space', 'space-name', 'project', 'root-canvas']

/**
 * The filter and scope words the caller gave, unquoted: `commandLine` quotes them once.
 * --root-canvas is among them only where it says where to look (for `node move` it is the
 * destination, which the command re-spells itself).
 */
function filterWords(
  o: Record<string, unknown>,
  impliedKind?: string,
  rootCanvasScope = true,
): string[] {
  return [
    ...(impliedKind ? [] : filterKinds(o).flatMap(kind => ['--kind', kind])),
    ...optionWords(o, [
      'state',
      'title',
      'spawned-by',
      ...SCOPE_KEYS.filter(key => rootCanvasScope || key !== 'root-canvas'),
    ]),
  ]
}

/**
 * Before connecting: a filter needs a valid state and --all; without --all the answer is the
 * same command, in the same scope, as a dry run. `rest` re-spells the caller's other options.
 */
export function validateBulkFilter(
  o: Record<string, unknown>,
  env: CliIo['env'] | undefined,
  command: string,
  rest: string[] = [],
  impliedKind?: string,
  { rootCanvasScope = true }: { rootCanvasScope?: boolean } = {},
): void {
  const kinds = filterKinds(o)
  if (!impliedKind && kinds.length > 1 && o.state !== undefined) {
    usage('--state needs one --kind: the same word means different things for different kinds.')
  }
  validateStateFilter(impliedKind ?? kinds[0], o.state)
  if (!o.all) {
    usage(
      `${o.kind !== undefined && !impliedKind ? '--kind' : 'A filter'} selects every matching node: add --all to confirm.`,
      'Preview it first with --dry-run.',
      [
        commandLine(
          'opencove',
          ...command.split(' '),
          ...filterWords(o, impliedKind, rootCanvasScope),
          ...rest,
          '--all',
          '--dry-run',
        ),
      ],
    )
  }
  // Checked before connecting, so a line that names no scope is refused by the same rule
  // whether the caller wrote it or an answer was about to suggest it. Where the environment is
  // not known (one command building another's input), the read that resolves the scope checks.
  if (env && o.space === undefined && o.project === undefined) {
    requireScopeOutside(env, command.split(' ').at(-1)!)
  }
}

/** Outside OpenCove a set write has no Space of its own to default to. */
function requireScopeOutside(env: CliIo['env'], verbNoun: string): void {
  if (env.OPENCOVE_ENV !== '1') {
    usage(
      `A filtered ${verbNoun} needs a scope: add --space <selector> or --project <selector>.`,
      'Inside OpenCove it defaults to your own Space.',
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
    title: titleFilterOption,
    'spawned-by': { ...spawnedByOption, description: 'Only nodes this node created directly' },
    'root-canvas': {
      type: 'boolean',
      description: 'Only nodes outside every Space',
      conflicts: ['space'],
    },
    all: { type: 'boolean', description: 'Confirm a filter: every match in scope' },
  }
}

/** The caller's options as unquoted words for `commandLine`, which quotes each one once. */
export function optionWords(o: Record<string, unknown>, keys: string[]): string[] {
  return keys.flatMap(key =>
    o[key] === undefined
      ? []
      : o[key] === true
        ? [`--${key}`]
        : o[key] === false
          ? [`--no-${key}`]
          : [o[key]].flat().flatMap(value => optionWord(key, String(value))),
  )
}

/**
 * Where the filter form looks: an explicit Space or project, else the caller's own container
 * (its Space, or the root canvas for a caller outside every Space). `rootCanvas`: only the nodes
 * outside every Space are selected from the project read.
 */
async function filterTarget(
  ctx: CommandContext,
  verbNoun: string,
  rootCanvas: boolean,
): Promise<{ target: Record<string, unknown>; rootCanvas: boolean }> {
  const o = ctx.options
  if (o.space !== undefined) {
    return { target: { space: { kind: 'spaceId', spaceId: o.space } }, rootCanvas }
  }
  // A relationship filter resolves its creator's project into the options, which is how a list
  // spans it. A set write keeps the caller's own Space until the caller names the project.
  const projectNamed = ctx.explicitOptions?.has('project') ?? o.project !== undefined
  if (projectNamed && o.project !== undefined) {
    return { target: { projectId: o.project }, rootCanvas }
  }
  requireScopeOutside(ctx.io.env, verbNoun)
  if (rootCanvas) {
    return { target: { projectId: await ctx.self('project') }, rootCanvas }
  }
  const { node } = (await ctx.invoke('node.get', {
    nodeId: await ctx.self('node'),
  })) as GetNodeResult
  // A caller outside every Space gets its own container too, the root canvas: a set write
  // reaches the nodes inside the project's Spaces only when the caller names the project.
  return node.spaceId
    ? { target: { space: { kind: 'spaceId', spaceId: node.spaceId } }, rootCanvas }
    : { target: { projectId: node.projectId }, rootCanvas: true }
}

/** The nodes a filter selects in scope, plus the scope envelope and the revision read at. */
export async function selectFiltered(
  ctx: CommandContext,
  verbNoun: string,
  { rootCanvasScope = true, kind }: { rootCanvasScope?: boolean; kind?: string } = {},
): Promise<BulkSelection> {
  const o = ctx.options
  // Several kinds: one read of every kind, kept to the kinds named.
  const kinds = kind ? [kind] : filterKinds(o)
  const query = {
    kind: kinds.length === 1 ? kinds[0] : undefined,
    ...(o['spawned-by'] !== undefined ? { spawnedByNodeId: o['spawned-by'] } : {}),
  }
  const { target, rootCanvas } = await filterTarget(
    ctx,
    verbNoun,
    rootCanvasScope && o['root-canvas'] === true,
  )
  const listed = (await ctx.invoke('node.list', { ...query, ...target })) as ListNodesResult
  const keep = (nodes: CanvasNodeSummaryDto[]) =>
    filterByTitle(filterByState(nodes, o.state), o.title).filter(
      node => kinds.length < 2 || kinds.includes(node.kind),
    )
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
export async function createdByCaller(
  ctx: CommandContext,
  projectId: string | null,
  read?: ListNodesResult,
) {
  const me = ctx.io.env.OPENCOVE_ENV === '1' ? await ctx.self('node') : (await ctx.whoami()).nodeId
  if (!me) {
    return () => false
  }
  const listed =
    read ??
    ((await ctx.invoke('node.list', {
      ...(projectId ? { projectId } : {}),
    })) as ListNodesResult)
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
  /**
   * `reason`: why a target that changed after it was selected was kept (unexpected_state, …), or
   * that its stop was not confirmed (stop_not_confirmed).
   */
  error?: { code: string; message: string; reason?: string }
  [field: string]: unknown
}

export interface BulkResult extends Partial<ScopedEnvelope> {
  changed: number
  failed: number
  dryRun: boolean
  revision?: number
  results: BulkRow[]
  warnings: string[]
  /** The same command over the whole project, when matches were left out. */
  next?: string[]
}

type RowError = NonNullable<BulkRow['error']>

/** Each failed row's exit code, kept beside its error object and out of the JSON. */
const ROW_EXIT_CODES = new WeakMap<object, number>()

/** Exit codes of a refusal that concerns one target: the rest of the set still goes ahead. */
const PER_TARGET_EXIT_CODES = [1, 2, 6]

/** `details.reason` of a stop that another Worker did not confirm (`terminal stop`). */
export const STOP_NOT_CONFIRMED = 'stop_not_confirmed'

function unconfirmedStopReason(error: CliError): string | undefined {
  const { reason } = (error.details ?? {}) as { reason?: unknown }
  return reason === STOP_NOT_CONFIRMED ? STOP_NOT_CONFIRMED : undefined
}

function rowErrorOf(error: unknown): RowError {
  // A target the Worker kept because it changed after it was selected says which way, as the
  // Worker's own rows do. A terminal that may still run says that its stop was not confirmed.
  const reason =
    error instanceof CliError
      ? (nodeTargetChangedPresentation(error)?.reason ?? unconfirmedStopReason(error))
      : undefined
  const row =
    error instanceof CliError
      ? { code: error.code, ...(reason ? { reason } : {}), message: error.message }
      : {
          code: 'common.unexpected',
          message: error instanceof Error ? error.message : String(error),
        }
  ROW_EXIT_CODES.set(row, error instanceof CliError ? error.exitCode : 1)
  return row
}

/**
 * The progress of a bulk verb's writes, so committed rows are never lost. A refusal of one target
 * (exit 1, 2, 6) is a failed row and the run goes on. Anything else (unreachable, unauthorized,
 * timed out) stops the run: before any write committed the command fails and nothing changed;
 * after one, that target is a failed row and every later target a not-sent row.
 */
export class BulkProgress {
  #committed = false
  #halted: RowError | undefined

  /** `notSent` words the error of a target never sent because `cause` stopped the run. */
  public constructor(private readonly notSentError: (cause: RowError) => RowError) {}

  public get halted(): boolean {
    return this.#halted !== undefined
  }

  /** A write went through: from now on every failure is reported as rows. */
  public commit(): void {
    this.#committed = true
  }

  /** The row error for a failed target; `whole` = the request covered several targets. */
  public fail(error: unknown, { whole = false } = {}): RowError {
    const row = rowErrorOf(error)
    const perTarget =
      !whole && error instanceof CliError && PER_TARGET_EXIT_CODES.includes(error.exitCode)
    if (!perTarget) {
      if (!this.#committed) {
        throw error
      }
      this.#halted = row
    }
    return row
  }

  public notSent(target: string, node?: BulkRow['node']): BulkRow {
    const error = this.notSentError(this.#halted ?? { code: 'common.unexpected', message: '' })
    ROW_EXIT_CODES.set(error, ROW_EXIT_CODES.get(this.#halted ?? {}) ?? 1)
    return { target, ok: false, changed: false, ...(node ? { node } : {}), error }
  }
}

/** The usual not-sent row error: the node was not changed. */
export const notChanged =
  (code: string) =>
  (cause: RowError): RowError => ({
    code,
    message: `Not sent because an earlier target failed (${cause.code}). This node was not changed.`,
  })

/**
 * The caller's command over the whole project, always as a dry run: a write that reaches further
 * than the one that ran is seen before it is run, whatever the caller's own --dry-run said. Its
 * scope words are swapped; --root-canvas goes with them only where it says where to look (for
 * `node move` it is the destination).
 */
function wholeProjectCommand(
  argv: readonly string[],
  project: string,
  rootCanvasScope: boolean,
): string {
  const words = [...argv]
  setOption(words, 'space', null)
  setOption(words, 'space-name', null)
  setOption(words, 'project', null)
  if (rootCanvasScope) {
    setOption(words, 'root-canvas', null, true)
  }
  const end = words.indexOf('--')
  words.splice(end === -1 ? words.length : end, 0, ...optionWord('project', project))
  return commandLine('opencove', ...previewWords(words))
}

/**
 * Matches the filter left out because they are elsewhere in the project: the caller's command for
 * the whole project as `next`, and one stderr line when nothing matched here at all.
 */
export function elsewhereNext(
  ctx: Pick<CommandContext, 'io' | 'argv'>,
  selection: Pick<ScopedEnvelope, 'scope' | 'elsewhere'> & { ids: string[] },
  { rootCanvasScope = true }: { rootCanvasScope?: boolean } = {},
): { next?: string[] } {
  const { scope, elsewhere } = selection
  if (!(elsewhere > 0) || !scope.project || !ctx.argv) {
    return {}
  }
  if (!selection.ids.length) {
    const here = scope.space ? `in Space ${JSON.stringify(scope.space.name)}` : 'on the root canvas'
    ctx.io.stderr.write(`Nothing matched ${here}; ${elsewhere} match elsewhere in this project.\n`)
  }
  const project = projectSelector(ctx.io.env, scope.project.id)
  return { next: [wholeProjectCommand(ctx.argv, project, rootCanvasScope)] }
}

/** Rows plus the envelope every bulk verb returns; the exit code is the first failed row's. */
export function bulkResult(
  rows: BulkRow[],
  options: {
    dryRun: boolean
    revision?: number
    warnings?: string[]
    selection?: BulkSelection
    ctx?: Pick<CommandContext, 'io' | 'argv'>
  },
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
    ...(selection && options.ctx ? elsewhereNext(options.ctx, selection) : {}),
  }
}

/** 0, or the exit code of the first failed row (1 when a Worker row carries none). */
export const bulkExitCode = (result: unknown): number => {
  const value = result as Partial<BulkResult> | null
  if (!((value?.failed ?? 0) > 0)) {
    return 0
  }
  const first = value?.results?.find(row => !row.ok)
  return (first?.error && ROW_EXIT_CODES.get(first.error)) || 1
}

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
      'next',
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

/** The kinds that are nouns with a list of their own; any other kind is listed by `node list`. */
const LISTED_KINDS = ['task', 'note', 'website', 'terminal', 'agent']

/**
 * --kind given with --node asserts instead of selecting: a named node of another kind is the
 * answer, before anything changes ("note delete Report" never deletes a task named Report).
 */
export async function assertNamedKinds(ctx: CommandContext, ids: readonly string[]): Promise<void> {
  if (!filterKinds(ctx.options).length) {
    return
  }
  const nodes = await Promise.all(
    ids.map(async id => ((await ctx.invoke('node.get', { nodeId: id })) as GetNodeResult).node),
  )
  for (const node of nodes) {
    const error = namedKindError(ctx.options, node)
    if (error) {
      throw error
    }
  }
}

/** The refusal for a named node that is not of a kind the caller's --kind names; else undefined. */
export function namedKindError(
  o: Record<string, unknown>,
  other: Pick<GetNodeResult['node'], 'id' | 'kind' | 'title' | 'projectId'>,
): CliError | undefined {
  const kinds = filterKinds(o)
  if (!kinds.length || kinds.includes(other.kind)) {
    return undefined
  }
  const name = other.title || other.id
  if (LISTED_KINDS.includes(kinds[0])) {
    return wrongKindError({
      name,
      wanted: kinds[0],
      nodes: [{ id: other.id, kind: other.kind }],
      projectId: other.projectId,
      writes: true,
    })
  }
  return new CliError(
    'node.unsupported_operation',
    1,
    `${JSON.stringify(name)} is ${kindWithArticle(other.kind)}, not ${kindWithArticle(kinds[0])}. Nothing was changed.`,
    undefined,
    { nodeId: other.id, kind: other.kind },
    undefined,
    [
      commandLine('opencove', 'node', 'list', '--kind', kinds[0], '--project', other.projectId),
      commandLine('opencove', 'node', 'get', '--node', other.id),
    ],
  )
}

/** The selected node IDs: the filter's matches in scope, or the explicit --node values. */
export async function selectTargets(
  ctx: CommandContext,
  verbNoun: string,
  filter: { rootCanvasScope?: boolean; kind?: string } = {},
): Promise<{ ids: string[]; selection?: BulkSelection }> {
  if (ctx.options.node !== undefined) {
    const ids = [...new Set([ctx.options.node].flat().map(String))]
    await assertNamedKinds(ctx, ids)
    return { ids }
  }
  const selection = await selectFiltered(ctx, verbNoun, filter)
  return { ids: selection.ids, selection }
}
