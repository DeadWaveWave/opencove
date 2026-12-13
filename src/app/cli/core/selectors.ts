import { shellWord } from './shellWord'
import type { Command, CommandArgs, OptionSpec } from './command'
import type { CliIo } from './io'
import { nearMatches, withRetarget, type CompactCandidate, type Retarget } from './selectorMisses'
import { commandWrites } from './commandWrites'
import { kindWithArticle } from './kindWording'
import { CliError } from './errors'
import { wrongKindError } from './wrongKind'
import { sessionIdentity, type Invoke } from './identity'
import { requireNodeLineage } from './nodeLineage'
import { resolveCurrentContainer } from './currentContainer'
import type {
  GetSpaceResult,
  ListProjectsResult,
  ListSpacesResult,
} from '../../../shared/contracts/dto'
import type { GetNodeResult, ListNodesResult } from '../../../shared/contracts/dto/nodeControl'

type Kind = NonNullable<OptionSpec['selector']>
type Candidate = {
  id: string
  kind?: string
  title?: string
  name?: string
  spaceId?: string | null
  spaceName?: string | null
  preview?: string
}
const locatorKeys = ['space', 'space-name', 'worker', 'branch', 'path']

/**
 * Whether the caller located a Space by another option. --branch and --path locate a Space
 * only beside --worker; elsewhere (worktree create --branch) they mean something else.
 */
export function spaceLocatorGiven(options: Record<string, unknown>, command: Command): boolean {
  return locatorKeys.some(
    key =>
      options[key] !== undefined &&
      ((key !== 'branch' && key !== 'path') || command.options?.worker !== undefined),
  )
}
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function exactTarget(kind: 'node' | 'space', selector: string, invoke: Invoke) {
  try {
    const found = await invoke(kind === 'node' ? 'node.get' : 'space.get', {
      [`${kind}Id`]: selector,
    })
    const target = kind === 'node' ? (found as GetNodeResult).node : (found as GetSpaceResult).space
    return target?.id === selector
      ? {
          projectId:
            kind === 'node'
              ? (found as GetNodeResult).node.projectId
              : (found as GetSpaceResult).projectId,
          spaceId: kind === 'node' ? (found as GetNodeResult).node.spaceId : undefined,
        }
      : undefined
  } catch (error) {
    if (!(error instanceof CliError) || error.code !== `${kind}.not_found`) {
      throw error
    }
    return undefined
  }
}

const OUTSIDE_HINT =
  'The match shown is outside where you looked: the first next command reads it; a preview of your command on it follows when the command has one.'

/**
 * An exact node ID outside the selected Space: the same answer as a title found elsewhere. The
 * message says where it is. A read is offered again with that Space (or without --space for the
 * root canvas); a write is shown first (`seenFirst`); then the list of the Space searched.
 */
async function wrongSpace(
  invoke: Invoke,
  key: string,
  selector: string,
  nodeId: string,
  spaceId: string | null,
  selected: string,
  command: { writes: boolean; dryRun: boolean; reference: boolean },
) {
  const { writes } = command
  // The Space the caller named says where the targets are: only a target's own answer moves it.
  const scope: Record<string, string | null> = command.reference ? {} : { space: spaceId }
  const { node } = (await invoke('node.get', { nodeId })) as GetNodeResult
  const spaces = await spaceNames(invoke, node.projectId)
  const where =
    spaceId === null
      ? 'on the root canvas'
      : `in Space ${JSON.stringify(spaces.get(spaceId) ?? spaceId)}`
  const selectedName = JSON.stringify(spaces.get(selected) ?? selected)
  // Only an exact ID or @self/@parent reaches here: names and prefixes were looked up in the Space.
  const subject = selector.startsWith('@')
    ? `${selector} is not in Space ${selectedName}`
    : `No node ${selector === nodeId ? 'with ID' : 'titled'} ${JSON.stringify(selector)} in Space ${selectedName}`
  return withRetarget(
    new CliError(
      'node.not_found',
      1,
      `${subject}. It is ${where}.${writes ? ' Nothing was changed.' : ''}`,
      writes ? OUTSIDE_HINT : 'The first next command uses the match shown.',
      {
        candidates: [
          compact('node', { id: nodeId, kind: node.kind, title: node.title, spaceId }, spaces),
        ],
      },
      undefined,
      [`opencove node list --space ${shellWord(selected)}`],
    ),
    writes
      ? seenFirst({ kind: 'node', key, dryRun: command.dryRun }, { selector, ids: [nodeId], scope })
      : { option: key, selector, ids: [nodeId], scope },
  )
}

export function applySelfDefaults(
  options: Record<string, unknown>,
  command: Command,
  env: CliIo['env'],
) {
  if (
    env.OPENCOVE_ENV !== '1' ||
    (command.operation === 'node.create' && options.near !== undefined)
  ) {
    return
  }
  const hasLocator = spaceLocatorGiven(options, command)
  const hasProject = options.project !== undefined
  for (const [key, spec] of Object.entries(command.options ?? {})) {
    if (
      !spec.defaultSelf ||
      options[key] !== undefined ||
      spec.defaultSelfUnless?.some(other => options[other] !== undefined) ||
      spec.conflicts?.some(other => options[other] !== undefined)
    ) {
      continue
    }
    // Explicit project selection is project-wide, not the caller's own space.
    if (key === 'space' && (hasLocator || hasProject)) {
      continue
    }
    options[key] = '@self'
  }
}

/** Exact ID, then exact title/name, then a unique-enough ID prefix (6+ characters). */
function exactMatches(selector: string, candidates: Candidate[]): Candidate[] {
  const ids = candidates.filter(candidate => candidate.id === selector)
  const names = candidates.filter(candidate => (candidate.title ?? candidate.name) === selector)
  return ids.length
    ? ids
    : names.length
      ? names
      : selector.length >= 6
        ? candidates.filter(candidate => candidate.id.startsWith(selector))
        : []
}

/** Where a lookup searched: a project (by default the caller's) and, for nodes, one Space. */
interface LookupScope {
  kind: Kind
  key: string
  projectId?: string
  spaceId?: string
  explicitProject: boolean
  writes: boolean
  /** The command declares --dry-run, so a guessed target can be previewed without writing. */
  dryRun: boolean
  /** A node selector that names one kind (--task, agent --node): names resolve among these. */
  nodeKinds?: readonly string[]
  /**
   * The selector is a placement reference (--near), not the command's target: an answer puts the
   * match in its place and leaves the scope options, which say where the targets are, alone.
   */
  reference?: boolean
}

/**
 * A write whose target is not what the caller named (a near-name guess, or a match found outside
 * the Space or project the caller looked in) is never handed back ready to run: the read command
 * first and, when the command declares --dry-run, the caller's command on the match as a preview.
 */
function seenFirst(
  scope: Pick<LookupScope, 'kind' | 'key' | 'dryRun'>,
  match: Pick<Retarget, 'selector' | 'ids' | 'label' | 'scope'>,
): Retarget {
  const lead = [readCommand(scope.kind, match.ids[0])]
  return scope.dryRun
    ? { option: scope.key, ...match, flags: ['--dry-run'], lead }
    : { option: scope.key, selector: match.selector, ids: [], lead }
}

const scopeLabel = (scope: LookupScope) =>
  scope.kind === 'space' ? 'Space' : (scope.nodeKinds?.[0] ?? scope.kind)

/** The read command for one target: a guessed target is shown, never written to. */
function readCommand(kind: Kind, id: string): string {
  return `opencove ${kind} get --${kind} ${shellWord(id)}`
}

/** Where to see every target the lookup could have matched. */
function listCommandFor(scope: LookupScope): string {
  const noun = scope.nodeKinds?.[0]
  const projectOption =
    scope.explicitProject && scope.projectId ? ` --project ${shellWord(scope.projectId)}` : ''
  if (scope.kind === 'project') {
    return 'opencove project list'
  }
  if (scope.spaceId !== undefined) {
    return `opencove ${noun ?? 'node'} list --space ${shellWord(scope.spaceId)}`
  }
  if (noun && noun !== 'agent') {
    return `opencove ${noun} list${scope.projectId ? ` --project ${shellWord(scope.projectId)}` : ''}`
  }
  return noun ? `opencove ${noun} list` : `opencove tree${projectOption}`
}

/** A name that matches only nodes of another kind than the selector takes. */
async function wrongNodeKind(
  invoke: Invoke,
  scope: LookupScope,
  selector: string,
  matches: Candidate[],
  nearOfKind: Candidate[],
): Promise<CliError> {
  const spaces = await spaceNames(invoke, scope.projectId)
  const near = nearMatches(selector, nearOfKind).map(candidate =>
    compact('node', candidate, spaces),
  )
  // The node exists, so this is not "not found": the same answer a command gives for an exact ID
  // of another kind.
  return wrongKindError({
    name: selector,
    wanted: scopeLabel(scope),
    nodes: matches,
    projectId: scope.projectId,
    writes: scope.writes,
    candidates: near.slice(0, 5),
  })
}
const idLike = (selector: string) =>
  uuidPattern.test(selector) || /^[0-9a-f]{6,}(?:-[0-9a-f-]*)?$/i.test(selector)

async function spaceNames(invoke: Invoke, projectId: string | undefined) {
  try {
    const { spaces } = (await invoke('space.list', { projectId })) as ListSpacesResult
    return new Map(spaces.map(space => [space.id, space.name]))
  } catch {
    return new Map<string, string>()
  }
}

async function projectName(invoke: Invoke, projectId: string | undefined) {
  if (!projectId) {
    return undefined
  }
  try {
    const { projects } = (await invoke('project.list', null)) as ListProjectsResult
    return projects?.find(project => project.id === projectId)?.name
  } catch {
    return undefined
  }
}

function compact(kind: Kind, candidate: Candidate, spaces: Map<string, string>): CompactCandidate {
  const space = candidate.spaceId ? spaces.get(candidate.spaceId) : undefined
  return {
    id: candidate.id,
    ...(kind === 'node'
      ? { kind: candidate.kind ?? 'node', title: candidate.title ?? '' }
      : { name: candidate.name ?? candidate.title ?? '' }),
    ...(kind === 'node' && space !== undefined ? { space } : {}),
    ...(candidate.preview !== undefined ? { preview: candidate.preview } : {}),
  }
}

async function notePreviews(invoke: Invoke, candidates: Candidate[]) {
  await Promise.all(
    candidates.map(async candidate => {
      if (candidate.kind !== 'note') {
        return
      }
      const detail = (await invoke('node.get', { nodeId: candidate.id })) as GetNodeResult
      const text = detail.node.data.kind === 'note' ? detail.node.data.text : ''
      const line = text.replace(/\s+/gu, ' ').trim()
      candidate.preview =
        line.length > 60 ? line.slice(0, 59).replace(/[\uD800-\uDBFF]$/, '') + '…' : line
    }),
  )
}

/** Several targets match: name each once and offer the caller's own command per ID. */
async function ambiguous(
  invoke: Invoke,
  scope: LookupScope,
  selector: string,
  matches: Candidate[],
) {
  const shown = matches.slice(0, 10)
  if (scope.kind === 'node') {
    await notePreviews(invoke, shown)
  }
  const spaces = scope.kind === 'node' ? await spaceNames(invoke, scope.projectId) : new Map()
  return withRetarget(
    new CliError(
      'cli.ambiguous',
      6,
      `${matches.length} ${scopeLabel(scope)}s match ${JSON.stringify(selector)}.${scope.writes ? ' Nothing was changed.' : ''}`,
      'Use the full ID to select one target.',
      { candidates: shown.map(candidate => compact(scope.kind, candidate, spaces)) },
    ),
    { option: scope.key, selector, ids: shown.map(candidate => candidate.id) },
  )
}

/** Matches of the selector outside the lookup scope: another Space, or another project. */
async function elsewhere(
  invoke: Invoke,
  scope: LookupScope,
  selector: string,
  projects: () => Promise<ListProjectsResult['projects']>,
) {
  if (scope.kind === 'project') {
    return []
  }
  const list = async (projectId: string) =>
    scope.kind === 'node'
      ? ((await invoke('node.list', { projectId })) as ListNodesResult).nodes
      : ((await invoke('space.list', { projectId })) as ListSpacesResult).spaces
  const found: { projectId: string; candidate: Candidate }[] = []
  const searched =
    scope.kind === 'node' && scope.spaceId !== undefined && scope.projectId
      ? [scope.projectId]
      : (await projects())
          .map(project => project.id)
          .filter(id => id !== scope.projectId)
          .slice(0, 20)
  for (const projectId of searched) {
    try {
      const listed = (await list(projectId)) as Candidate[]
      const ofKind = scope.nodeKinds
        ? listed.filter(candidate => scope.nodeKinds?.includes(candidate.kind ?? ''))
        : listed
      const matches = exactMatches(selector, ofKind).filter(
        candidate => scope.spaceId === undefined || candidate.spaceId !== scope.spaceId,
      )
      found.push(...matches.map(candidate => ({ projectId, candidate })))
    } catch {
      // A project the caller may not read is not evidence either way.
    }
  }
  return found
}

/** Nothing matched in scope: say where we looked by name, the near misses, and the next command. */
async function notFound(
  invoke: Invoke,
  scope: LookupScope,
  selector: string,
  candidates: Candidate[],
  projects: () => Promise<ListProjectsResult['projects']>,
  wrongKind?: string,
): Promise<CliError> {
  const { kind } = scope
  const [projectLabel, spaces, outside] = await Promise.all([
    projectName(invoke, scope.projectId),
    spaceNames(invoke, kind === 'node' ? scope.projectId : undefined),
    elsewhere(invoke, scope, selector, projects),
  ])
  const where =
    kind === 'project'
      ? ''
      : scope.spaceId !== undefined
        ? ` in Space ${JSON.stringify(spaces.get(scope.spaceId) ?? scope.spaceId)}`
        : projectLabel !== undefined || scope.projectId
          ? ` in project ${JSON.stringify(projectLabel ?? scope.projectId)}`
          : ''
  const looked = idLike(selector) ? 'with ID' : kind === 'node' ? 'titled' : 'named'
  const label = scopeLabel(scope)
  let outsideText = ''
  let outsideCandidates: CompactCandidate[] = []
  let retarget: Retarget | undefined
  let outsideWrite = false
  if (outside.length) {
    const first = outside[0]
    const sameProject = first.projectId === scope.projectId
    const outsideSpaces = sameProject ? spaces : await spaceNames(invoke, first.projectId)
    outsideCandidates = outside
      .slice(0, 5)
      .map(({ candidate }) => compact(kind, candidate, sameProject ? spaces : outsideSpaces))
    if (outside.length === 1) {
      const space = first.candidate.spaceId ? outsideSpaces.get(first.candidate.spaceId) : undefined
      const otherProject = sameProject ? undefined : await projectName(invoke, first.projectId)
      outsideText = ` It is ${
        kind === 'node' && sameProject
          ? first.candidate.spaceId
            ? `in Space ${JSON.stringify(space ?? first.candidate.spaceId)}`
            : 'on the root canvas'
          : `in project ${JSON.stringify(otherProject ?? first.projectId)}`
      }.`
      const match = {
        selector,
        ids: [first.candidate.id],
        label: outsideCandidates[0].title ?? outsideCandidates[0].name,
        scope: scope.reference
          ? {}
          : {
              ...(scope.spaceId !== undefined ? { space: first.candidate.spaceId ?? null } : {}),
              ...(scope.explicitProject ? { project: first.projectId } : {}),
            },
      }
      outsideWrite = scope.writes
      retarget = scope.writes ? seenFirst(scope, match) : { option: scope.key, ...match }
    } else {
      outsideText = ` ${outside.length} matches are outside that scope.`
    }
  }
  const near = nearMatches(selector, candidates).map(candidate => compact(kind, candidate, spaces))
  const shown = [
    ...outsideCandidates,
    ...near.filter(c => !outside.some(o => o.candidate.id === c.id)),
  ].slice(0, 5)
  // A fuzzy guess is only ever read: a command that writes gets the read command first and,
  // when it declares --dry-run, a preview against the guess; never a ready-to-run write.
  let guessed = false
  if (!retarget && !outside.length && near.length === 1) {
    const nearLabel = near[0].title ?? near[0].name
    if (scope.writes) {
      guessed = true
      retarget = seenFirst(scope, { selector, ids: [near[0].id], label: nearLabel })
    } else {
      retarget = { option: scope.key, selector, ids: [near[0].id], label: nearLabel }
    }
  }
  const listCommand = listCommandFor(scope)
  const error = new CliError(
    `${kind}.not_found`,
    1,
    `No ${label} ${looked} ${JSON.stringify(selector)}${where}.${outsideText}${wrongKind ? ` This is a known ${wrongKind} ID, not ${kindWithArticle(kind)} ID.` : ''}${scope.writes ? ' Nothing was changed.' : ''}`,
    [
      selector.length < 6 && candidates.some(candidate => candidate.id.startsWith(selector))
        ? 'ID prefixes need at least 6 characters.'
        : '',
      guessed
        ? 'The match shown is a guess: the first next command reads it.'
        : outsideWrite
          ? OUTSIDE_HINT
          : retarget
            ? 'The first next command uses the match shown.'
            : 'List the available targets with the next command.',
    ]
      .filter(Boolean)
      .join(' '),
    shown.length ? { candidates: shown } : undefined,
    undefined,
    [listCommand],
  )
  return retarget ? withRetarget(error, retarget) : error
}
export async function resolveSelectors(
  command: Command,
  args: CommandArgs,
  io: CliIo,
  invoke: Invoke,
  identity = sessionIdentity(io.env, invoke),
) {
  const o = args.options
  if (o['spawned-by'] !== undefined) {
    await requireNodeLineage(invoke)
  }
  const currentContainer = await resolveCurrentContainer(command, args, io, invoke, identity.self)
  let projectId: string | undefined = currentContainer ? String(o.project) : undefined
  const projects = async () =>
    ((await invoke('project.list', null)) as ListProjectsResult).projects ?? []
  const wrongKind = async (kind: Kind, selector: string) => {
    if (kind !== 'project' && (await projects()).some(candidate => candidate.id === selector)) {
      return 'project'
    }
    for (const other of ['space', 'node'] as const) {
      // Probe in order so a known kind avoids further diagnostic reads.
      if (other !== kind && (await exactTarget(other, selector, invoke))) {
        return other
      }
    }
    return undefined
  }
  const writes = commandWrites(command)
  const scopedMatch = async (
    kind: Kind,
    key: string,
    selector: string,
    all: Candidate[],
    lookup: {
      projectId?: string
      spaceId?: string
      explicitProject?: boolean
      reference?: boolean
    },
  ) => {
    // An exact ID is the caller's own choice of target: the command checks its kind.
    const nodeKinds =
      kind === 'node' && !all.some(candidate => candidate.id === selector)
        ? command.options?.[key]?.nodeKinds
        : undefined
    const candidates = nodeKinds
      ? all.filter(candidate => nodeKinds.includes(candidate.kind ?? ''))
      : all
    const matches = exactMatches(selector, candidates)
    const scope: LookupScope = {
      kind,
      key,
      projectId: lookup.projectId,
      spaceId: lookup.spaceId,
      explicitProject: lookup.explicitProject === true,
      writes,
      dryRun: command.options?.['dry-run'] !== undefined,
      ...(nodeKinds ? { nodeKinds } : {}),
      ...(lookup.reference ? { reference: true } : {}),
    }
    if (matches.length === 1) {
      return matches[0].id
    }
    if (matches.length > 1) {
      throw await ambiguous(invoke, scope, selector, matches)
    }
    const otherKinds = nodeKinds ? exactMatches(selector, all) : []
    if (otherKinds.length) {
      throw await wrongNodeKind(invoke, scope, selector, otherKinds, candidates)
    }
    throw await notFound(
      invoke,
      scope,
      selector,
      candidates,
      projects,
      await wrongKind(kind, selector),
    )
  }
  if (!currentContainer && command.options?.project?.selector && o.project !== undefined) {
    const selector = String(o.project)
    if (selector === '@parent') {
      throw new CliError('cli.usage', 2, '@parent selects a node. Use a project selector here.')
    }
    projectId =
      selector === '@self'
        ? await identity.self('project')
        : await scopedMatch('project', 'project', selector, await projects(), {})
    o.project = projectId
  }
  // Only a project the caller chose constrains exact IDs; a defaulted one scopes names only.
  const explicitProject = projectId !== undefined && args.explicitOptions?.has('project')
  const explicitSpace = args.explicitOptions?.has('space') === true
  const checkProject = (kind: 'node' | 'space', selector: string, targetProjectId: string) => {
    if (explicitProject && targetProjectId !== projectId) {
      throw new CliError(
        `${kind}.not_found`,
        1,
        `${kind === 'node' ? 'Node' : 'Space'} ${JSON.stringify(selector)} belongs to project ${JSON.stringify(targetProjectId)}, not to the selected project ${JSON.stringify(projectId)}`,
        `Drop --project to address ${kindWithArticle(kind)} by its full ID across projects.`,
      )
    }
  }
  // Scope names and prefixes to the session project, including commands whose only
  // project flag is a lookup filter. An explicit project always takes precedence.
  const scopeProject = async () => {
    if (!projectId && io.env.OPENCOVE_ENV === '1') {
      projectId = await identity.self('project')
    }
    if (!projectId) {
      const caller = await identity.whoami()
      if (caller.caller === 'session-grant') {
        projectId = caller.projectId ?? undefined
      }
    }
    return projectId
  }
  const scopeCreatorLookup = async () => {
    // An explicit Space supplies lookup context; --project alone filters child results.
    if (!explicitProject || explicitSpace) {
      return scopeProject()
    }
    if (io.env.OPENCOVE_ENV === '1') {
      return identity.self('project')
    }
    const caller = await identity.whoami()
    return caller.caller === 'session-grant' ? (caller.projectId ?? undefined) : projectId
  }
  // A command with a destination (--to) uses --space only to say where its targets are.
  const hasDestination = command.options?.to?.selector === 'space'
  const selectorKeys = [
    'space',
    'node',
    // A move destination is a target Space, resolved after the nodes it receives and before
    // the reference the nodes are placed beside, which is looked up in it.
    ...(hasDestination ? ['to'] : []),
    ...Object.keys(command.options ?? {}).filter(
      key => key !== 'node' && command.options?.[key].selector === 'node',
    ),
  ]
  for (const key of selectorKeys) {
    const kind = command.options?.[key]?.selector as 'space' | 'node'
    const isTarget = key === kind || key === 'near' || key === 'to'
    // A placement reference is looked up where the nodes land: in the destination when the
    // command has one (anywhere in the project when none is given), never in the Space that
    // scopes the targets. A command without a destination creates in --space, reference included.
    const reference = key === 'near' && hasDestination
    const lookupSpace = !(kind === 'node' && isTarget) ? undefined : reference ? o.to : o.space
    if (
      (currentContainer && kind === 'space') ||
      !command.options?.[key]?.selector ||
      o[key] === undefined
    ) {
      continue
    }
    // Project/Space membership filters constrain results and action targets, not creators.
    const checkResolvedProject = (selector: string, targetProjectId: string) => {
      if (isTarget) {
        checkProject(kind, selector, targetProjectId)
      }
    }
    const resolveOne = async (selector: string): Promise<string> => {
      if (selector === '@parent') {
        if (kind !== 'node') {
          throw new CliError(
            'cli.usage',
            2,
            '@parent selects a node. Use a Space or project selector here.',
          )
        }
        await requireNodeLineage(invoke)
        const result = (await invoke('node.resolveCallerSelector', {
          selector: '@parent',
          ...(io.env.OPENCOVE_ENV === '1' && io.env.OPENCOVE_NODE_ID
            ? { expectedCallerNodeId: io.env.OPENCOVE_NODE_ID }
            : {}),
        })) as { id: string }
        if (explicitProject && isTarget) {
          const target = await exactTarget('node', result.id, invoke)
          if (target) {
            checkResolvedProject(selector, target.projectId)
          }
        }
        return result.id
      }
      if (selector === '@self') {
        // Resolution order matters: failure must prevent any later target lookup.
        const ownId = await identity.self(kind)
        if (explicitProject && isTarget) {
          const target = await exactTarget(kind, ownId, invoke)
          if (target) {
            checkResolvedProject(selector, target.projectId)
          }
        }
        return ownId
      }
      // Lists default to the active project. Probe a full UUID through the global
      // read operation so an exact ID still works across projects. A UUID-shaped
      // title may fall through to name resolution when no such ID exists.
      if (uuidPattern.test(selector)) {
        const target = await exactTarget(kind, selector, invoke)
        if (target) {
          checkResolvedProject(selector, target.projectId)
          return selector
        }
        // Names and prefixes of a closed window stay unresolved; only its full ID is evidence.
        if (command.options?.[key]?.acceptClosedNodeIds) {
          return selector
        }
      }
      // One list call per selector, without retries or speculative writes.
      const project = await (isTarget ? scopeProject() : scopeCreatorLookup())
      const result = (await invoke(kind === 'space' ? 'space.list' : 'node.list', {
        projectId: project,
        ...(lookupSpace !== undefined ? { space: { kind: 'spaceId', spaceId: lookupSpace } } : {}),
      })) as ListSpacesResult | ListNodesResult
      const candidates =
        kind === 'space' ? (result as ListSpacesResult).spaces : (result as ListNodesResult).nodes
      // @compat cli-legacy-input-handling
      // Legacy IDs need the same global exact-ID precedence as UUIDs. Only probe
      // when the list has no exact ID, before accepting a name or a prefix.
      if (!uuidPattern.test(selector) && !candidates.some(candidate => candidate.id === selector)) {
        const target = await exactTarget(kind, selector, invoke)
        if (target) {
          checkResolvedProject(selector, target.projectId)
          return selector
        }
      }
      return scopedMatch(kind, key, selector, candidates, {
        projectId: project ?? result.projectId ?? undefined,
        spaceId: lookupSpace !== undefined ? String(lookupSpace) : undefined,
        explicitProject,
        reference: key === 'near',
      })
    }
    const given = [o[key]].flat().map(String)
    const resolved = Array.isArray(o[key])
      ? Promise.all((o[key] as string[]).map(resolveOne))
      : resolveOne(String(o[key]))
    // Space resolution establishes the scope before resolving node selectors.
    o[key] = await resolved
    // A relationship filter spans the selected creator's current project unless explicitly scoped.
    if (!isTarget && !explicitProject && !explicitSpace) {
      const target = await exactTarget('node', String(o[key]), invoke)
      if (target) {
        o.project = target.projectId
      }
    }
    if (kind === 'node' && isTarget && explicitSpace && !reference) {
      // All selector forms pass the same membership check before execution.
      // Exact-ID probes are reused by the per-run read cache.
      await Promise.all(
        [o[key]].flat().map(async (id, index) => {
          const target = await exactTarget('node', String(id), invoke)
          if (!target) {
            throw new CliError(
              'node.not_found',
              1,
              `Node ${JSON.stringify(id)} was not found in the selected space ${JSON.stringify(o.space)}`,
              undefined,
              undefined,
              undefined,
              [`opencove node list --space ${shellWord(String(o.space))}`],
            )
          }
          if (target.spaceId !== o.space) {
            throw await wrongSpace(
              invoke,
              key,
              given[index] ?? String(id),
              String(id),
              target.spaceId ?? null,
              String(o.space),
              {
                writes,
                dryRun: command.options?.['dry-run'] !== undefined,
                reference: key === 'near',
              },
            )
          }
        }),
      )
    }
    if (
      key === 'space' &&
      kind === 'space' &&
      !explicitProject &&
      Object.entries(command.options ?? {}).some(
        ([optionKey, option]) =>
          option.selector === 'node' && (optionKey !== 'near' || o.near !== undefined),
      )
    ) {
      // An explicitly chosen space may belong to a different project than the session.
      const found = await exactTarget('space', String(o.space), invoke)
      projectId = found?.projectId ?? projectId
    }
  }
  return identity
}
