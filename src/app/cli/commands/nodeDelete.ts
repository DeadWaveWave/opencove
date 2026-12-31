import type {
  DeleteNodeResult,
  DeleteNodeTargetResult,
} from '../../../shared/contracts/dto/nodeControl'
import { NODE_DELETE_MAX_TARGETS } from '../../../shared/contracts/controlSurface/operations/domains/nodeDelete'
import { defineCommand } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'
import {
  assertNamedKinds,
  BulkProgress,
  bulkExitCode,
  bulkFilterOptions,
  createdByCaller,
  elsewhereNext,
  FILTER_KEYS,
  selectFiltered,
  selectionExpectations,
  usesFilter,
  validateBulkFilter,
} from './bulkSelection'
import type { ScopedEnvelope } from './listScope'

const NODE_KINDS = [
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

export const nodeDeleteOutput = declaredOutput(
  [
    'changed',
    'failed',
    'dryRun',
    'requiresIncludingSelf',
    'revision',
    'results',
    'results.target',
    'results.ok',
    'results.changed',
    'results.node',
    'results.node.id',
    'results.node.kind',
    'results.node.title',
    'results.node.spaceId',
    'results.node.frame',
    'results.node.labelColor',
    'results.node.runningSession',
    'results.node.linkedTaskId',
    'results.node.linkedAgentNodeId',
    'results.node.data',
    'results.runtimeCleanup',
    'results.session',
    'results.error',
    'results.createdByYou',
    'scope',
    'scope.project',
    'scope.space',
    'scope.rootCanvas',
    'elsewhere',
    'warnings',
    'next',
    'nodeId',
    'projectId',
    'spaceId',
    'runtimeCleanup',
    'runtimeCleanup.attempted',
    'runtimeCleanup.ok',
    'session',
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
        node: { id: 'node-123', kind: 'terminal', title: 'Tests', runningSession: false },
      },
    ],
    warnings: [],
  },
)

type DeleteOutput = Omit<DeleteNodeResult, 'revision' | 'results'> & {
  revision?: number
  results: Array<DeleteNodeTargetResult & { createdByYou?: boolean }>
} & Partial<ScopedEnvelope>

type Part = Omit<DeleteNodeResult, 'revision'> & { revision?: number }

function failedPart(results: DeleteNodeTargetResult[]): Part {
  return {
    changed: 0,
    failed: results.length,
    dryRun: false,
    requiresIncludingSelf: false,
    results,
    warnings: [],
  }
}

function merge(parts: Part[], dryRun: boolean): DeleteOutput {
  const results: DeleteNodeTargetResult[] = parts.flatMap(part => part.results ?? [])
  const warnings = [...new Set(parts.flatMap(part => part.warnings ?? []))]
  const last = parts.findLast(part => part.revision !== undefined)
  return {
    changed: results.filter(result => result.changed).length,
    failed: results.filter(result => !result.ok).length,
    dryRun,
    requiresIncludingSelf: parts.some(part => part.requiresIncludingSelf),
    ...(last ? { revision: last.revision } : {}),
    results,
    warnings,
  }
}

/**
 * Send batches in order; each batch is one atomic write, the set is not. A failing batch does
 * not hide the batches already committed: its targets are failed rows, those never sent are
 * not-sent rows, and the merged result is returned (BulkProgress, shared with every bulk verb).
 * Before any batch committed, the failure fails the command: nothing was deleted.
 */
async function sendBatches(
  batches: string[][],
  send: (nodeIds: string[]) => Promise<Part>,
): Promise<Part[]> {
  const progress = new BulkProgress(cause => ({
    code: 'node.delete_not_sent',
    message: `Not sent because an earlier batch failed (${cause.code}). This node was not deleted.`,
  }))
  const parts: Part[] = []
  for (const batch of batches) {
    if (progress.halted) {
      parts.push(
        failedPart(
          batch.map(target => ({
            target,
            ok: false,
            changed: false,
            error: progress.notSent(target).error,
          })),
        ),
      )
      continue
    }
    try {
      // eslint-disable-next-line no-await-in-loop -- Batches commit in order, one write each.
      const part = await send(batch)
      parts.push(part)
      if (!part.dryRun) {
        progress.commit()
      }
    } catch (error) {
      const reason = progress.fail(error, { whole: true })
      parts.push(
        failedPart(batch.map(target => ({ target, ok: false, changed: false, error: reason }))),
      )
    }
  }
  return parts
}

/** @internal */
export const sendBatchesForTests = sendBatches

/** A one-node answer as a batch: a released Worker returns only its original one-node fields. */
function asBulkPart(result: Partial<DeleteNodeResult>, nodeId: string, dryRun: boolean): Part {
  if (Array.isArray(result.results)) {
    return result as Part
  }
  return {
    changed: 1,
    failed: 0,
    dryRun,
    requiresIncludingSelf: false,
    ...(result.revision !== undefined ? { revision: result.revision } : {}),
    results: [
      {
        target: nodeId,
        ok: true,
        changed: true,
        ...(result.runtimeCleanup ? { runtimeCleanup: result.runtimeCleanup } : {}),
      },
    ],
    warnings: [],
  }
}

export const nodeDeleteCommand = defineCommand({
  path: ['node', 'delete'],
  summary: 'Delete canvas nodes, one by one or every match of a filter',
  description:
    'Deletes at once, as Close does; --dry-run previews the same rows plus createdByYou. Agents and terminals stop; a linked task keeps its agent session. Batches of 50, each atomic: a failed batch keeps the earlier ones deleted and sends no later one.',
  examples: [
    'opencove node delete node-123 --dry-run',
    'opencove node delete --node node-123 --node node-456',
    'opencove node delete --kind terminal --state exited --all --dry-run',
  ],
  connect: true,
  mutation: true,
  operation: 'node.delete',
  // Targets of the filter form are known only after listing; execute builds each request.
  serverValidation: true,
  render: nodeDeleteOutput,
  options: {
    node: {
      type: 'string',
      valueName: 'selector',
      multiple: true,
      description: 'Node to delete; repeat for several (with --kind: only if it is that kind)',
      // --kind stays with a named node: there it asserts the kind instead of selecting by it.
      conflicts: FILTER_KEYS.filter(key => key !== 'kind'),
    },
    ...bulkFilterOptions(NODE_KINDS, 'delete'),
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
    'including-self': {
      type: 'boolean',
      description: 'Allow it to include your own node (ends your session)',
    },
  },
  validateBeforeConnect: ({ options: o }, env) => {
    if (o.node !== undefined) {
      return
    }
    if (!usesFilter(o)) {
      usage(
        'Choose what to delete: --node <selector> (repeatable), or --kind <kind> --all.',
        'Preview a filtered delete with --dry-run.',
      )
    }
    validateBulkFilter(o, env, 'node delete')
  },
  exitCode: bulkExitCode,
  async execute(ctx) {
    const o = ctx.options
    const dryRun = o['dry-run'] === true
    const selection = o.node !== undefined ? undefined : await selectFiltered(ctx, 'delete')
    const ids = selection ? selection.ids : [o.node].flat().map(String)
    if (!selection) {
      await assertNamedKinds(ctx, ids)
    }
    const unique = [...new Set(ids)]
    // What the caller selected with goes with every request: a node converted, moved to another
    // Space, renamed or changed state since it was listed is refused by the Worker, in the write.
    const expected = await selectionExpectations(ctx, 'node.delete', selection)
    if (o.node !== undefined && unique.length === 1) {
      // The single-node form keeps its original result fields (nodeId, runtimeCleanup, …).
      return await ctx.invoke('node.delete', {
        nodeId: unique[0],
        ...(dryRun ? { dryRun: true } : {}),
        ...(o['including-self'] ? { includingSelf: true } : {}),
        ...expected,
      })
    }
    const batches: string[][] = []
    for (let start = 0; start < unique.length; start += NODE_DELETE_MAX_TARGETS) {
      batches.push(unique.slice(start, start + NODE_DELETE_MAX_TARGETS))
    }
    const send = async (nodeIds: string[], preview: boolean) => {
      const flags = {
        ...(preview ? { dryRun: true } : {}),
        ...(o['including-self'] ? { includingSelf: true } : {}),
        ...expected,
      }
      if (nodeIds.length !== 1) {
        return (await ctx.invoke('node.delete', { nodeIds, ...flags })) as DeleteNodeResult
      }
      // One node takes the one-node form, which every Worker accepts (nodeIds is newer).
      const single = (await ctx.invoke('node.delete', {
        nodeId: nodeIds[0],
        ...flags,
      })) as Partial<DeleteNodeResult>
      return asBulkPart(single, nodeIds[0], preview)
    }
    if (!dryRun && !o['including-self'] && batches.length > 1) {
      // Self-protection covers the whole selection: find the caller before any batch writes.
      for (const batch of batches) {
        // eslint-disable-next-line no-await-in-loop -- Stop at the first batch holding the caller.
        if ((await send(batch, true)).requiresIncludingSelf) {
          // The real request is refused by the Worker with nothing changed.
          // eslint-disable-next-line no-await-in-loop
          await send(batch, false)
        }
      }
    }
    const merged = merge(await sendBatches(batches, batch => send(batch, dryRun)), dryRun)
    if (dryRun) {
      const mine = await createdByCaller(ctx, selection?.scope.project?.id ?? null)
      merged.results = merged.results.map(row => ({
        ...row,
        createdByYou: row.node ? mine(row.node.id) : false,
      }))
    }
    if (!selection) {
      return merged
    }
    const { scope, elsewhere, revision } = selection
    // An empty selection writes nothing and still reports the revision it was read at.
    return {
      ...merged,
      revision: merged.revision ?? revision,
      scope,
      elsewhere,
      ...elsewhereNext(ctx, selection),
    }
  },
})
