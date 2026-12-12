import type {
  CanvasArrangeFrame,
  CanvasArrangeResult,
} from '../../../shared/contracts/dto/canvasArrange'
import { defineCommand, type CommandContext } from '../core/command'
import { usage } from '../core/errors'
import { declaredOutput } from './declaredOutput'

export const canvasArrangeCommand = defineCommand({
  path: ['canvas', 'arrange'],
  summary: "Tidy a project's canvas or one Space, like Arrange in the app",
  usage: '[--space <selector>] [--project <selector>] [--dry-run]',
  description:
    'Without --space, Spaces move whole (inside kept) above loose windows; with --space its contents are packed (child Spaces whole). Each arranged Space fits its content, undoing space update --grow. Windows snap to standard sizes unless "Preserve window sizes" is on; membership is kept.',
  connect: true,
  operation: 'canvas.arrange',
  requireOperationDiscovery: true,
  options: {
    space: {
      type: 'string',
      valueName: 'selector',
      defaultSelf: false,
      description: 'Arrange inside this Space instead of the root canvas',
    },
    project: {
      type: 'string',
      valueName: 'selector',
      description: "Arrange this project's root canvas",
    },
    'dry-run': {
      type: 'boolean',
      description: 'Report what would change without writing',
    },
  },
  dryRunClause: arrangeDryRunClause,
  render: {
    ...declaredOutput(
      [
        'changed',
        'revision',
        'projectId',
        'spaceId',
        'dryRun',
        'moved',
        'nodes',
        'spaces',
        'warnings',
        'overlaps',
      ],
      {
        changed: true,
        revision: 42,
        projectId: 'project-123',
        spaceId: null,
        moved: { nodes: 0, spaces: 0 },
        nodes: [],
      },
    ),
    columns: ['kind', 'title', 'from', 'to', 'size'],
    tableRows: arrangeTableRows,
  },
  examples: [
    'opencove canvas arrange',
    'opencove canvas arrange --dry-run',
    'opencove canvas arrange --space Review',
  ],
  async execute(ctx) {
    const result = (await ctx.invoke('canvas.arrange', ctx.input)) as CanvasArrangeResult
    writeSummary(result, ctx)
    writeOverlapNotice(result, ctx)
    return result
  },
  buildInput({ options: o }) {
    if (o.space === undefined && o.project === undefined) {
      usage(
        'Supply --project or --space to choose what to arrange. Nothing was changed.',
        undefined,
        ['opencove project list', 'opencove space list'],
      )
    }
    // A Space names its own project; sending both could only disagree.
    return {
      ...(o.space !== undefined ? { spaceId: o.space } : { projectId: o.project }),
      ...(o['dry-run'] === true ? { dryRun: true } : {}),
    }
  },
})

/** At most this many window titles are named; the rest are counted. */
const NAMED = 3

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

/** `6 nodes ("A", "B", "C" and 3 more) and 2 Spaces`, or '' when nothing moves. */
function movedPhrase(result: CanvasArrangeResult) {
  const titles = (result.nodes ?? []).map(node => JSON.stringify(node.title || node.id))
  const more = titles.length > NAMED ? ` and ${titles.length - NAMED} more` : ''
  const named = titles.length ? ` (${titles.slice(0, NAMED).join(', ')}${more})` : ''
  const spaces = (result.spaces ?? []).filter(
    ({ from, to }) => from && (from.x !== to.x || from.y !== to.y),
  )
  return [
    ...(titles.length ? [`${plural(titles.length, 'node')}${named}`] : []),
    ...(spaces.length ? [plural(spaces.length, 'Space')] : []),
  ].join(' and ')
}

/** `Space "Review" changed 2412×1544 → 2148×1084` for each Space whose size changes. */
function sizePhrases(result: CanvasArrangeResult, verb: string) {
  return (result.spaces ?? []).flatMap(({ name, spaceId, from, to }) =>
    from && (from.width !== to.width || from.height !== to.height)
      ? [
          `Space ${JSON.stringify(name || spaceId)} ${verb} ${from.width}×${from.height} → ${to.width}×${to.height}`,
        ]
      : [],
  )
}

/** `Space "Review"` (or `the canvas`) for the arranged target. */
function subject(result: CanvasArrangeResult) {
  if (!result.spaceId) {
    return 'the canvas'
  }
  const row = (result.spaces ?? []).find(space => space.spaceId === result.spaceId)
  return row ? `Space ${JSON.stringify(row.name || row.spaceId)}` : 'the Space'
}

/** -o table: one row per Space or window that moves or changes size. */
function arrangeTableRows(value: unknown) {
  const result = value as Partial<CanvasArrangeResult>
  const at = (frame: CanvasArrangeFrame | null) => (frame ? `${frame.x},${frame.y}` : '')
  const size = (from: CanvasArrangeFrame | null, to: CanvasArrangeFrame) =>
    from && (from.width !== to.width || from.height !== to.height)
      ? `${from.width}×${from.height} → ${to.width}×${to.height}`
      : ''
  return [
    ...(result.spaces ?? []).map(({ name, spaceId, from, to }) => ({
      kind: 'space',
      title: name || spaceId,
      from: at(from),
      to: at(to),
      size: size(from, to),
    })),
    ...(result.nodes ?? []).map(({ kind, title, id, from, to }) => ({
      kind,
      title: title || id,
      from: at(from),
      to: at(to),
      size: size(from, to),
    })),
  ]
}

/** Whether the Worker sent what the sentences need; a sparse result gets no sentence. */
function isFullResult(result: Partial<CanvasArrangeResult>): result is CanvasArrangeResult {
  return typeof result.changed === 'boolean'
}

/** One clause naming what a dry run would move and resize. */
function arrangeDryRunClause(value: unknown): string | undefined {
  const result = value as Partial<CanvasArrangeResult>
  // An older or sparser Worker may omit the rows: fall back to the generic dry-run clause.
  if (!isFullResult(result)) {
    return undefined
  }
  const noRoom = (result.warnings ?? []).includes('space_no_room')
  if (!result.changed) {
    return noRoom
      ? `there is no room to grow ${subject(result)} inside its parent and its content does not fit its size, so nothing would move`
      : `${subject(result)} is already arranged; nothing would move`
  }
  const moved = movedPhrase(result)
  const parts = [
    ...(moved ? [`would move ${moved}`] : []),
    ...sizePhrases(result, 'would change'),
    ...(noRoom ? ['there is no room to grow it inside its parent, so it would keep its size'] : []),
  ]
  // Rows missing (a sparser Worker): the generic clause says the change is in the result.
  return parts.length ? parts.join('; ') : undefined
}

/** One stderr line after a real arrange: what moved and which Space sizes changed. */
function writeSummary(value: unknown, ctx: Pick<CommandContext, 'io'>) {
  const result = value as Partial<CanvasArrangeResult>
  if (result.dryRun || !isFullResult(result)) {
    return
  }
  const noRoom = (result.warnings ?? []).includes('space_no_room')
  const target = subject(result)
  if (!result.changed) {
    ctx.io.stderr.write(
      noRoom
        ? 'Notice: there is no room to grow the Space inside its parent and its content does not fit its size, so nothing was arranged.\n'
        : `${target[0].toUpperCase()}${target.slice(1)} is already arranged. Nothing was changed.\n`,
    )
    return
  }
  const moved = movedPhrase(result)
  const parts = [
    ...(moved ? [`moved ${moved}`] : []),
    ...sizePhrases(result, 'changed'),
    ...(noRoom ? ['there was no room to grow it inside its parent, so it kept its size'] : []),
  ]
  ctx.io.stderr.write(`Arranged ${target}${parts.length ? `: ${parts.join('; ')}` : ''}.\n`)
}

/**
 * A grown Space may now overlap a neighbour; the app allows it, so the arrange succeeds and says
 * so in one sentence, naming the arrange that separates them.
 */
function writeOverlapNotice(
  result: CanvasArrangeResult,
  ctx: Pick<CommandContext, 'io' | 'options'>,
) {
  const [first, ...rest] = result.overlaps ?? []
  if (!first) {
    return
  }
  const other =
    first.with.kind === 'space'
      ? `Space ${JSON.stringify(first.with.name)}`
      : `${first.with.nodeKind} ${JSON.stringify(first.with.name)}`
  const verb = result.dryRun ? 'would overlap' : 'now overlaps'
  const more = rest.length > 0 ? ` (and ${rest.length} more)` : ''
  const separate = first.parentSpaceId
    ? `"opencove canvas arrange --space ${first.parentSpaceId}"`
    : // Runs as written for the person outside OpenCove too, who has no default project.
      `"opencove canvas arrange --project ${result.projectId}" (the whole canvas)`
  ctx.io.stderr.write(
    `Space ${JSON.stringify(first.spaceName)} ${verb} ${other}${more}; ${separate} separates them.\n`,
  )
}
