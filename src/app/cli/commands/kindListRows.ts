import type { CommandContext } from '../core/command'
import type { ListSpacesResult } from '../../../shared/contracts/dto/controlSurface'
import type { CanvasNodeSummaryDto } from '../../../shared/contracts/dto/nodeControl'
import type { ListScope } from './listScope'

/**
 * The kind lists (`task list`, `note list`, `website list`, `terminal list`) print a compact row
 * per item: what the kind is about, with the Space by name. `--full`, `--fields` and `-o table`
 * read the full rows, so existing projections and table columns keep working.
 */
export type ListedKind = 'task' | 'note' | 'website' | 'terminal'

type Options = CommandContext['options']

export function wantsFullRows(options: Options): boolean {
  return options.full === true || options.fields !== undefined || options.output === 'table'
}

interface Envelope {
  projectId?: string | null
  scope?: ListScope
  elsewhere?: number
  revision?: number
}

/** Adds `space` (the Space's name, null on the root canvas) to each row; one space.list at most. */
export async function withSpaceNames<T extends { spaceId?: string | null }>(
  ctx: Pick<CommandContext, 'invoke'>,
  envelope: Envelope,
  rows: T[],
): Promise<Array<T & { space: string | null }>> {
  const names = new Map<string, string>()
  const scoped = envelope.scope?.space
  if (scoped) {
    names.set(scoped.id, scoped.name)
  }
  const projectId = envelope.scope?.project?.id ?? envelope.projectId
  if (projectId && rows.some(row => row.spaceId && !names.has(row.spaceId))) {
    const { spaces } = (await ctx.invoke('space.list', { projectId })) as ListSpacesResult
    for (const space of spaces ?? []) {
      names.set(space.id, space.name)
    }
  }
  return rows.map(row => ({
    ...row,
    space: row.spaceId ? (names.get(row.spaceId) ?? row.spaceId) : null,
  }))
}

type NodeRow = CanvasNodeSummaryDto & { space: string | null }
type TerminalRow = {
  id: string
  title: string
  space: string | null
  state: string
  exitCode: number | null
  /** Ended by terminal stop (the Worker's run record); absent otherwise. */
  stopped?: true
  command: string | null
}

const head = (row: { id: string; title: string; space: string | null }) => ({
  id: row.id,
  title: row.title,
  space: row.space,
})

const nodeRow =
  (columns: (data: NonNullable<CanvasNodeSummaryDto['data']>) => object) => (row: unknown) => {
    const node = row as NodeRow
    return { ...head(node), ...columns(node.data ?? { kind: node.kind }) }
  }

/** Each kind's own columns; a column is omitted when it carries nothing. */
const compactRows: Record<ListedKind, (row: unknown) => object> = {
  task: nodeRow(data => ({
    status: data.status,
    priority: data.priority,
    ...(data.tags?.length ? { tags: data.tags } : {}),
    ...(data.linkedAgentNodeId ? { agent: data.linkedAgentNodeId } : {}),
  })),
  note: nodeRow(data => ({
    ...(data.preview !== undefined ? { preview: data.preview } : {}),
    ...(data.chars !== undefined ? { chars: data.chars } : {}),
  })),
  website: nodeRow(data => ({ url: data.url, ...(data.pinned ? { pinned: true } : {}) })),
  terminal: row => {
    const terminal = row as TerminalRow
    return {
      ...head(terminal),
      state: terminal.state,
      ...(terminal.exitCode !== null && terminal.exitCode !== undefined
        ? { exitCode: terminal.exitCode }
        : {}),
      ...(terminal.stopped ? { stopped: true } : {}),
      ...(terminal.command ? { command: terminal.command } : {}),
    }
  },
}

/** The compact envelope: scope facts once, no per-row project or Space IDs. */
export function compactList(kind: ListedKind, listKey: string, result: Envelope, rows: unknown[]) {
  return {
    ...(result.scope ? { scope: result.scope } : {}),
    ...(result.elsewhere !== undefined ? { elsewhere: result.elsewhere } : {}),
    ...(result.revision !== undefined ? { revision: result.revision } : {}),
    [listKey]: rows.map(compactRows[kind]),
  }
}

/** One sentence every kind list help states about its row shape. */
export const FULL_ROWS_HELP =
  'Rows are compact; --full, --fields and -o table read full node rows, with projectId and spaceId on the envelope.'

/** note list's row sentence: where the whole text is, since a preview is only the first line. */
export const NOTE_ROWS_HELP =
  'Whole notes: --fields id,title,data.text (or note get). --full and -o table read full rows.'

/** A table footer line when a preview is shorter than its note: a preview is not the note. */
export function notePreviewFooter(value: unknown): string | undefined {
  const nodes = (value as { nodes?: Array<{ data?: { preview?: unknown; chars?: unknown } }> })
    ?.nodes
  const cut = (nodes ?? []).some(
    ({ data }) =>
      typeof data?.preview === 'string' &&
      typeof data.chars === 'number' &&
      data.preview.length < data.chars,
  )
  return cut ? 'Previews are first lines; whole text: opencove note get <note>' : undefined
}
