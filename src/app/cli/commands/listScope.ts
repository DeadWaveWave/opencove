import type { CommandContext } from '../core/command'
import { setOption } from '../core/wordEdits'
import { shellWord } from '../core/shellWord'
import type {
  GetSpaceResult,
  ListProjectsResult,
} from '../../../shared/contracts/dto/controlSurface'
import type {
  CanvasNodeSummaryDto,
  ListNodesResult,
} from '../../../shared/contracts/dto/nodeControl'
import { titleMatches } from '../../../shared/contracts/dto/nodeTargetMatch'

/** Where a list or filtered bulk command looked: one Space, the root canvas, or the whole project. */
export interface ListScope {
  project: { id: string; name: string } | null
  space: { id: string; name: string } | null
  rootCanvas?: true
}

export interface ScopedEnvelope {
  scope: ListScope
  /** Items that match the same filters in the rest of the caller's project. */
  elsewhere: number
  /** Present when elsewhere > 0: the caller's own command for the whole project. */
  next?: string[]
}

/** The one line every list help states. */
export const SCOPE_RULE_HELP =
  'Scope: your Space; --project @self = whole project. Results name it and count matches elsewhere.'

type Invoke = CommandContext['invoke']

export function isProjectScope(scope: ListScope): boolean {
  return scope.space === null && scope.rootCanvas !== true
}

export async function describeScope(
  invoke: Invoke,
  target: { projectId: string | null; spaceId: string | null; rootCanvas?: boolean },
): Promise<ListScope> {
  let projectId = target.projectId
  let space: ListScope['space'] = null
  if (target.spaceId) {
    const found = (await invoke('space.get', { spaceId: target.spaceId })) as GetSpaceResult
    space = { id: target.spaceId, name: found.space?.name ?? target.spaceId }
    projectId ??= found.projectId ?? null
  }
  let project: ListScope['project'] = null
  if (projectId) {
    const { projects } = (await invoke('project.list', null)) as ListProjectsResult
    project = { id: projectId, name: projects?.find(item => item.id === projectId)?.name ?? '' }
  }
  return { project, space, ...(target.rootCanvas && !space ? { rootCanvas: true as const } : {}) }
}

/** Count project-wide matches that the scoped result did not include. */
export function countElsewhere(
  inScope: ReadonlyArray<{ id: string }>,
  projectWide: ReadonlyArray<{ id: string }>,
): number {
  const seen = new Set(inScope.map(item => item.id))
  return projectWide.filter(item => !seen.has(item.id)).length
}

/**
 * Scope and elsewhere count of a node.list based result. `keep` applies the same client-side
 * filters (state, title, root canvas) to the project-wide read as to the scoped one.
 */
export async function nodeListScope(
  ctx: Pick<CommandContext, 'invoke'>,
  result: Pick<ListNodesResult, 'projectId' | 'spaceId'>,
  scoped: ReadonlyArray<{ id: string }>,
  query: { kind?: unknown; spawnedByNodeId?: unknown; rootCanvas?: boolean },
  keep: (nodes: CanvasNodeSummaryDto[]) => CanvasNodeSummaryDto[],
): Promise<ScopedEnvelope> {
  const scope = await describeScope(ctx.invoke, {
    projectId: result.projectId,
    spaceId: result.spaceId,
    rootCanvas: query.rootCanvas,
  })
  if (isProjectScope(scope) || !scope.project) {
    return { scope, elsewhere: 0 }
  }
  const wide = (await ctx.invoke('node.list', {
    projectId: scope.project.id,
    ...(query.kind !== undefined ? { kind: query.kind } : {}),
    ...(query.spawnedByNodeId !== undefined ? { spawnedByNodeId: query.spawnedByNodeId } : {}),
  })) as ListNodesResult
  return { scope, elsewhere: countElsewhere(scoped, keep(wide.nodes ?? [])) }
}

/** Exact, case-insensitive title match; repeated --title means any of them. */
export function filterByTitle<T extends { title?: string | null }>(
  nodes: T[],
  titles: unknown,
): T[] {
  if (titles === undefined) {
    return nodes
  }
  // The Worker's write check compares titles the same way (titleMatches).
  const wanted = [titles].flat().map(String)
  return nodes.filter(node => titleMatches(node.title, wanted))
}

export const titleFilterOption = {
  type: 'string' as const,
  valueName: 'text',
  multiple: true,
  description: 'Exact title, any case; repeat for any of several',
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const SELF_PROJECT = /--project "?@self"?(?:\s|$)/

/** One footer line for -o table: what was listed where, and what the scope left out. */
export function scopeFooter(value: unknown, count: number, noun: string): string | undefined {
  const envelope = value as Partial<ScopedEnvelope> | null
  const scope = envelope?.scope
  if (!scope) {
    return undefined
  }
  const where = scope.space
    ? scope.space.name
    : scope.rootCanvas
      ? 'the root canvas'
      : scope.project
        ? `project ${scope.project.name || scope.project.id}`
        : 'all projects'
  const elsewhere = envelope.elsewhere ?? 0
  // `next` (withScopeNext) names the project as the caller can: @self inside it, else its ID.
  const self =
    !scope.project || !envelope.next || envelope.next.some(line => SELF_PROJECT.test(line))
  const project = self ? '@self' : shellWord(scope.project!.id)
  return `${plural(count, noun)} in ${where}${
    elsewhere > 0 ? ` · ${elsewhere} more elsewhere in this project (--project ${project})` : ''
  }`
}

/** Table footer for node lists: names the kind when every listed node shares one. */
export function nodeScopeFooter(value: unknown, count: number): string | undefined {
  const nodes = (value as { nodes?: Array<{ kind?: string }> } | null)?.nodes ?? []
  const kinds = new Set(nodes.map(node => node.kind))
  const only = kinds.size === 1 ? [...kinds][0] : undefined
  return scopeFooter(value, count, only ?? 'node')
}

/**
 * How the caller names this project in a command it runs next: `@self` from inside it, else its ID
 * (a caller outside OpenCove has no `@self`).
 */
export function projectSelector(
  env: Record<string, string | undefined>,
  projectId: string,
): string {
  return env.OPENCOVE_ENV === '1' && env.OPENCOVE_PROJECT_ID === projectId ? '@self' : projectId
}

/**
 * The caller's own list command over the whole project: Space and root-canvas scoping dropped
 * (with any `drop` flags), `--project <project>` added unless a project is already named or
 * `project` is null (not known).
 */
export function projectWideCommand(
  argv: readonly string[],
  drop: readonly string[] = [],
  project: string | null = '@self',
): string {
  const words = [...argv]
  for (const option of ['space', 'space-name']) {
    setOption(words, option, null)
  }
  for (const option of ['root-canvas', ...drop]) {
    setOption(words, option, null, true)
  }
  const end = words.indexOf('--')
  const named = words
    .slice(0, end === -1 ? undefined : end)
    .some(word => word === '--project' || word.startsWith('--project='))
  if (!named && project !== null) {
    setOption(words, 'project', project)
  }
  return ['opencove', ...words.map(shellWord)].join(' ')
}

/** A scoped list that left matches out gains `next` (right after `elsewhere`) to list them all. */
export function withScopeNext(
  value: unknown,
  argv: readonly string[],
  env: Record<string, string | undefined>,
): unknown {
  const envelope = value as Partial<ScopedEnvelope> | null
  if (
    !envelope?.scope?.project ||
    isProjectScope(envelope.scope) ||
    typeof envelope.elsewhere !== 'number' ||
    envelope.elsewhere <= 0
  ) {
    return value
  }
  const next = [projectWideCommand(argv, [], projectSelector(env, envelope.scope.project.id))]
  return Object.fromEntries(
    Object.entries(envelope).flatMap(entry =>
      entry[0] === 'elsewhere' ? [entry, ['next', next]] : entry[0] === 'next' ? [] : [entry],
    ),
  )
}
