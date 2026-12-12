import type { CommandContext, RenderSpec } from './command'
import type { GetNodeResult } from '../../../shared/contracts/dto/nodeControl'
import { ENVELOPE_KEYS, get } from './render'
import { CliError } from './errors'
import { rowFieldsAdvice } from './fieldAdvice'
import { contentField, rowFieldPath } from './fieldAliases'

/** Missing kind-specific content must not look like a successfully read empty note. */
export function nodeFieldNotice(
  value: unknown,
  options: Record<string, unknown>,
  spec?: RenderSpec,
): string | undefined {
  const nodeKey = spec?.rawItemKey ?? spec?.listKey ?? spec?.itemKey
  if (options.fields === undefined || !['node', 'nodes'].includes(nodeKey ?? '')) {
    return undefined
  }
  const fields = String(options.fields)
    .split(',')
    .map(field => field.trim())
  const missing = new Set<string>()
  const names = new Set<string>()
  const envelope = value as { node?: unknown; nodes?: unknown[] } | null
  const nodes = envelope?.nodes ?? (envelope?.node ? [envelope.node] : [])
  for (const node of nodes) {
    const kind = get(node, 'kind')
    if (typeof kind !== 'string') {
      continue
    }
    for (const field of fields) {
      // A key of the result beside its node (changed, previous, …) is not a node field.
      if (
        ENVELOPE_KEYS.has(field) ||
        (field !== 'node' && field !== 'nodes' && Object.hasOwn(envelope ?? {}, field))
      ) {
        continue
      }
      const declared = spec?.rawPaths ? [] : (spec?.fields ?? [])
      const relative = contentField(field.replace(/^nodes?\./, ''), declared)
      if (spec?.projectedEnvelopeFields?.includes(relative)) {
        continue
      }
      if (spec?.rawPaths && !/^nodes?\./.test(field) && !spec.aliases?.[field]) {
        continue
      }
      if (get(node, rowFieldPath(node, relative, declared)) === undefined) {
        missing.add(`${relative} (${kind})`)
        names.add(relative)
      }
    }
  }
  return missing.size
    ? `Notice: requested fields are absent on returned node kinds: ${[...missing].join(', ')}. Note content is data.text; use node get for full content. ${rowFieldsAdvice(nodes, [...names], spec)}`
    : undefined
}

const DETAIL_READ_CONCURRENCY = 8

/** The selected fields only node get carries (`text` names `data.text` here). */
function selectedDetailFields(
  options: Record<string, unknown>,
  detail: readonly string[],
  declared: readonly string[],
): string[] {
  if (options.fields === undefined) {
    return []
  }
  return String(options.fields)
    .split(',')
    .map(field => contentField(field.trim().replace(/^nodes\./, ''), declared))
    .filter(field => detail.includes(field))
}

/**
 * An explicit `--fields` that names a detail field (`labelColor`, `text`) is a request for it: the
 * rows the output will show (the list's own limit; `--limit 0` is every row) are read with
 * node.get, one per row. Other rows and every unselected list keep node.list's summary. A row
 * whose read fails keeps its summary and is named in `unavailable`: one gone node never fails the
 * list.
 */
export async function withDetailFields<T extends { id: string; data?: unknown }>(
  ctx: Pick<CommandContext, 'invoke' | 'options'>,
  nodes: T[],
  spec: RenderSpec & { detailFields: readonly string[] },
): Promise<{ nodes: T[]; unavailable: string[] }> {
  const unavailable: string[] = []
  if (!selectedDetailFields(ctx.options, spec.detailFields, spec.fields ?? []).length) {
    return { nodes, unavailable }
  }
  const limit = ctx.options.limit === undefined ? undefined : Number(ctx.options.limit)
  const count =
    limit !== undefined && limit > 0
      ? limit
      : limit === 0 || ctx.options.full === true
        ? nodes.length
        : (spec.defaultLimit ?? nodes.length)
  const rows = [...nodes]
  const shown = rows.slice(0, count)
  for (let i = 0; i < shown.length; i += DETAIL_READ_CONCURRENCY) {
    await Promise.all(
      shown.slice(i, i + DETAIL_READ_CONCURRENCY).map(async (row, offset) => {
        // Only a node that is gone since the list is skipped; any other failure (an
        // unreachable Worker, a timeout) is the list's failure, never an empty detail.
        const read = await ctx.invoke('node.get', { nodeId: row.id }).then(
          value => (value as GetNodeResult).node,
          (error: unknown) => {
            if (error instanceof CliError && error.code === 'node.not_found') {
              return undefined
            }
            throw error
          },
        )
        if (!read) {
          unavailable.push(row.id)
          return
        }
        rows[i + offset] = {
          ...row,
          ...(read.labelColor !== undefined ? { labelColor: read.labelColor } : {}),
          data: { ...(row.data as object | undefined), ...read.data },
        }
      }),
    )
  }
  return { nodes: rows, unavailable: rows.filter(r => unavailable.includes(r.id)).map(r => r.id) }
}
