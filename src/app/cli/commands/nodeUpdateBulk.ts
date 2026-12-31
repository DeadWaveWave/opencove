import type {
  CanvasNodeDetailDto,
  GetNodeResult,
  ManagedCanvasNodeKind,
  UpdateNodeResult,
} from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext } from '../core/command'
import { CliError, usage } from '../core/errors'
import { kindWithArticle } from '../core/kindWording'
import {
  BulkProgress,
  bulkResult,
  namedKindError,
  notChanged,
  optionWords,
  selectionExpectations,
  selectTargets,
  usesFilter,
  validateBulkFilter,
  type BulkRow,
  type SelectionExpectations,
} from './bulkSelection'
import { quotedText } from '../core/visibleText'
import { frameNotice } from './nodeFrame'
import { labelColorInput, requestedFrame } from './nodeGeometry'
import type { CliIo } from '../core/io'

/** What a set of nodes can share; everything else names one node and is refused on a set. */
const SET_KEYS = ['color', 'width', 'height', 'pinned']
const PASS_KEYS = [...SET_KEYS, 'allow-overlap']
const ONE_NODE_KEYS = [
  'title',
  'frame',
  'x',
  'y',
  'text',
  'requirement',
  'priority',
  'status',
  'tag',
  'clear-tags',
  'url',
  'session-mode',
  'profile',
]

/** Before connecting: the bulk form takes set attributes only, and a filter needs --all. */
export function validateBulkUpdate(o: Record<string, unknown>, env: CliIo['env']): void {
  const single = ONE_NODE_KEYS.filter(key => o[key] !== undefined)
  if (single.length) {
    usage(
      `${single.map(key => `--${key}`).join(', ')} ${single.length > 1 ? 'apply' : 'applies'} to one node at a time; several nodes share only --color, --width, --height and --pinned. Nothing was changed.`,
      'Update that node with its own command and a single --node.',
    )
  }
  if (o.node === undefined && !usesFilter(o, { title: false })) {
    usage(
      'Choose what to update: --node <selector> (repeatable), or --kind <kind> --all.',
      'Preview a filtered update with --dry-run.',
    )
  }
  if (!SET_KEYS.some(key => o[key] !== undefined)) {
    usage('Nothing to update: add --color, --width, --height or --pinned.')
  }
  requestedFrame(o)
  if (usesFilter(o, { title: false })) {
    validateBulkFilter(o, env, 'node update', optionWords(o, PASS_KEYS))
  }
}

/** Which updatable kinds take --pinned; the keys are the kinds node update supports. */
const PINNABLE: Record<ManagedCanvasNodeKind, boolean> = {
  note: false,
  task: false,
  website: true,
  agent: false,
  terminal: false,
  document: false,
  folder: false,
}
const UPDATABLE: readonly string[] = Object.keys(PINNABLE)

async function updateOne(
  ctx: CommandContext,
  nodeId: string,
  dryRun: boolean,
  progress: BulkProgress,
  expected: SelectionExpectations,
): Promise<{ row: BulkRow; result?: UpdateNodeResult }> {
  const o = ctx.options
  const failed = (error: unknown, node?: BulkRow['node']) => ({
    row: {
      target: nodeId,
      ok: false,
      changed: false,
      ...(node ? { node } : {}),
      error: progress.fail(error),
    },
  })
  let node: CanvasNodeDetailDto
  try {
    node = ((await ctx.invoke('node.get', { nodeId })) as GetNodeResult).node
  } catch (error) {
    return failed(error)
  }
  const summary = { id: node.id, kind: node.kind, title: node.title }
  // Read again per target: a node converted since the set was checked is a failed row.
  const otherKind = namedKindError(o, node)
  if (otherKind) {
    return failed(otherKind, summary)
  }
  if (!UPDATABLE.includes(node.kind)) {
    return failed(
      new CliError(
        'node.unsupported_operation',
        1,
        `${kindWithArticle(node.kind)} node cannot be updated; node update supports ${UPDATABLE.join(', ')} nodes. Nothing was changed.`,
      ),
      summary,
    )
  }
  if (o.pinned !== undefined && !PINNABLE[node.kind as ManagedCanvasNodeKind]) {
    return failed(
      new CliError(
        'common.invalid_input',
        2,
        `--pinned applies to website nodes, not to ${kindWithArticle(node.kind)} node. Nothing was changed.`,
      ),
      summary,
    )
  }
  const frame = requestedFrame(o)
  try {
    const result = (await ctx.invoke('node.update', {
      kind: node.kind as ManagedCanvasNodeKind,
      nodeId,
      ...(frame ? { frame } : {}),
      ...(o['allow-overlap'] ? { allowOverlap: true } : {}),
      ...labelColorInput(o),
      ...(o.pinned !== undefined ? { data: { pinned: o.pinned === true } } : {}),
      // A dry run asks the Worker, so each row is what the real run would do (guard included).
      ...(dryRun ? { dryRun: true } : {}),
      // The Worker refuses a node that no longer matches the selection when it writes.
      ...expected,
    })) as UpdateNodeResult
    if (!dryRun) {
      progress.commit()
    }
    // The adjusted-size notice the single-node form gives, once per target the Worker adjusted.
    const applied = result.node?.frame
    if (
      frame &&
      applied &&
      frameKeys.some(key => frame[key] !== undefined && frame[key] !== applied[key])
    ) {
      ctx.io.stderr.write(frameNotice(`${node.kind} ${quotedText(node.title)}`, applied, dryRun))
    }
    const row = { target: nodeId, ok: true, changed: result.changed, node: summary }
    // What this row replaced; older Workers do not send it.
    return { row: result.previous ? { ...row, previous: result.previous } : row, result }
  } catch (error) {
    return failed(error, summary)
  }
}

/**
 * Several nodes or a filter: one node.update per target, in order. node.update takes one node,
 * and a set update is a handful of independent writes, so each target reports its own outcome;
 * once one is written, a later failure never hides it (BulkProgress).
 */
const frameKeys = ['x', 'y', 'width', 'height'] as const

export async function executeBulkUpdate(ctx: CommandContext) {
  const dryRun = ctx.options['dry-run'] === true
  const { ids, selection } = await selectTargets(ctx, 'update')
  // Its --title would be a new title, never a filter: it is not part of the selection.
  const expected = ids.length
    ? await selectionExpectations(ctx, 'node.update', selection, { title: false })
    : {}
  const progress = new BulkProgress(notChanged('node.update_not_sent'))
  const rows: BulkRow[] = []
  const warnings: string[] = []
  let revision: number | undefined
  for (const id of ids) {
    if (progress.halted) {
      rows.push(progress.notSent(id))
      continue
    }
    // eslint-disable-next-line no-await-in-loop -- One write per target, in order.
    const { row, result } = await updateOne(ctx, id, dryRun, progress, expected)
    rows.push(row)
    revision = result?.revision ?? revision
    warnings.push(...(result?.warnings ?? []))
  }
  return bulkResult(rows, { dryRun, revision, warnings, selection, ctx })
}
