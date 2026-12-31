import { randomUUID } from 'node:crypto'
import type {
  CanvasNodeDetailDto,
  CanvasNodeSummaryDto,
  CanvasNodeDetailDataDto,
  CanvasNodeFrameDto,
  CreateNodeInput,
  DeleteNodeResult,
  ListNodesResult,
  TerminalRunDto,
  UpdateNodeResult,
} from '../../../shared/contracts/dto/nodeControl'
import type { GetSpaceResult } from '../../../shared/contracts/dto/controlSurface'
import type {
  ListMountsResult,
  ListWorkerEndpointsResult,
} from '../../../shared/contracts/dto/topology'
import { isSameScopePath } from '../../../shared/utils/mountPathScope'
import { defineCommand, type CommandContext } from '../core/command'
import { CliError, usage, withMessage } from '../core/errors'
import { requireWorkerOperation } from '../core/operationDiscovery'
import { commandLine } from '../core/shellWord'
import { outcomeUnknown } from '../core/transport'
import { declaredOutput } from './declaredOutput'
import { stopAndSettle } from './terminalStopBulk'
import {
  createReplacement,
  readTerminalsFirst,
  startedNothing,
  terminalsAround,
  unknownCreation,
} from './terminalRestartCreate'
import {
  DEFAULT_TERMINAL_WAIT_MS,
  asTerminalNode,
  outputTail,
  parseTerminalUntil,
  readTerminalNode,
  reportCommandExit,
  terminalCwd,
  terminalEndpoint,
  terminalResult,
  terminalWaitCommand,
  terminalWaitExitCode,
  waitForTerminal,
  type TerminalNode,
} from './terminalRun'

/**
 * What the restart replaced: the old terminal as it ended, with its last lines and the directory
 * it ran in (null when not recorded), always present so a caller compares it with `cwd` directly.
 */
function replacedFacts(node: TerminalNode, tail: string[]) {
  return {
    nodeId: node.id,
    state: node.terminal.state,
    ...(node.terminal.stopped ? { stopped: true } : {}),
    exitCode: node.terminal.exitCode,
    outputTail: tail,
    cwd: terminalCwd(node),
  }
}

/** The folder scope a Space's boundary gives its target mount, which a launch takes first. */
function boundaryScopeRoot(space: GetSpaceResult['space']): string | null {
  const mountId = space.targetMountId?.trim()
  const boundary = space.boundary as Partial<GetSpaceResult['space']['boundary']> | undefined
  if (!mountId || !boundary?.allowedMountIds?.includes(mountId)) {
    return null
  }
  const root = boundary.scopesByMountId?.[mountId]?.rootPath
  return typeof root === 'string' && root.trim() ? root : null
}

interface NewTerminalPlace {
  cwd: string | null
  endpointId: string | null
}

/**
 * The directory and the Worker a terminal created next to `old` starts in, read from what the Worker resolves them
 * from when it creates one (nodeCreationTarget, resolveSpaceMountContext): in a Space, the folder
 * scope of its mount or else its directory; on the root canvas, the project's first mount. A
 * terminal records the directory of the Space it started in, not of the Space it was moved to, so
 * the old terminal's own `cwd` cannot tell. Null when the reads do not say (an older Worker, a
 * Space without a directory): the preview then claims none.
 */
async function newTerminalPlace(ctx: CommandContext, old: TerminalNode): Promise<NewTerminalPlace> {
  const [space, mounts] = await Promise.all([
    old.spaceId
      ? ctx.invoke('space.get', { spaceId: old.spaceId }).then(
          result => (result as Partial<GetSpaceResult>).space ?? null,
          () => null,
        )
      : null,
    ctx.invoke('mount.list', { projectId: old.projectId }).then(
      result => (result as Partial<ListMountsResult>).mounts ?? null,
      () => null,
    ),
  ])
  if (!old.spaceId) {
    const first = mounts?.[0]
    return {
      cwd: first?.rootPath?.trim() ? first.rootPath : null,
      endpointId: first?.endpointId ?? null,
    }
  }
  return {
    cwd: space && (boundaryScopeRoot(space) ?? (space.directoryPath?.trim() || null)),
    endpointId: space && mounts && spaceEndpoint(space, mounts),
  }
}

/** The Worker of the Space's location. A Space without one is inferred only while all are on one. */
function spaceEndpoint(
  space: GetSpaceResult['space'],
  mounts: ListMountsResult['mounts'],
): string | null {
  const target = mounts.find(mount => mount.mountId === space.targetMountId)
  const endpoints = new Set((target ? [target] : mounts).map(mount => mount.endpointId))
  return endpoints.size === 0 ? 'local' : endpoints.size === 1 ? [...endpoints][0]! : null
}

/** Whether the new terminal is known to start in another directory than the old one ran in. */
function cwdDiffers(place: NewTerminalPlace, replaced: NewTerminalPlace): boolean {
  return place.cwd !== null && replaced.cwd !== null && !isSameScopePath(place.cwd, replaced.cwd)
}

const placeOf = (node: TerminalNode): NewTerminalPlace => ({
  cwd: terminalCwd(node),
  endpointId: terminalEndpoint(node),
})

interface RestartWorker {
  endpointId: string
  displayName: string
}

/**
 * The Workers of both terminals when they are known to differ: a folder can have the same path on two
 * computers. A name that cannot be read is the id.
 */
async function changedWorkers(
  ctx: CommandContext,
  place: NewTerminalPlace,
  replaced: NewTerminalPlace,
): Promise<{ worker: RestartWorker; replaced: RestartWorker } | null> {
  if (
    place.endpointId === null ||
    replaced.endpointId === null ||
    place.endpointId === replaced.endpointId
  ) {
    return null
  }
  const endpoints = await ctx.invoke('endpoint.list', {}).then(
    result => (result as Partial<ListWorkerEndpointsResult>).endpoints ?? [],
    () => [],
  )
  const named = (endpointId: string): RestartWorker => ({
    endpointId,
    displayName: endpoints.find(item => item.endpointId === endpointId)?.displayName ?? endpointId,
  })
  return { worker: named(place.endpointId), replaced: named(replaced.endpointId) }
}

function noCommand(node: TerminalNode): CliError {
  return new CliError(
    'terminal.no_command',
    2,
    `${JSON.stringify(node.title)} is a shell without a command: there is nothing to run again (type into it with terminal send). Nothing was changed.`,
    undefined,
    { reason: 'no_command', nodeId: node.id },
  )
}

/**
 * Restarting the terminal this command runs in would stop it before the new terminal starts (the
 * old one is stopped first, to free its port or lock), so it is refused before any change.
 */
function selfRefusal(node: TerminalNode): CliError {
  return new CliError(
    'common.invalid_input',
    2,
    `${JSON.stringify(node.title)} is the terminal this command runs in: stopping it would end the restart before the new terminal starts. Nothing was changed. Run terminal restart from another terminal.`,
    undefined,
    { reason: 'restart_self', nodeId: node.id },
  )
}

/**
 * The Worker's refusal names the operation it checked (node.delete); the caller asked for a
 * restart, so the refusal says that, keeps its reason, and says where a person can do it.
 */
function asRestartRefusal(error: unknown): unknown {
  if (!(error instanceof CliError) || !error.message.startsWith('node.delete ')) {
    return error
  }
  const message = `terminal restart ${error.message.slice('node.delete '.length)}`.replace(
    /stop it in OpenCove/u,
    'restart it in OpenCove (stop it there, then run its command again)',
  )
  return withMessage(error, message, error.hint)
}

/**
 * The checks `node delete --dry-run` performs (creation tree, the caller's own node), asked of the
 * Worker before anything changes. Returns whether the target is the caller's own terminal.
 */
async function deletePreflight(ctx: CommandContext, node: TerminalNode) {
  try {
    const preview = (await ctx.invoke(
      'node.delete',
      { nodeId: node.id, dryRun: true },
      { timeoutMs: 20_000 },
    )) as DeleteNodeResult
    return preview.requiresIncludingSelf === true
  } catch (error) {
    throw asRestartRefusal(error)
  }
}

type TerminalData = Extract<CanvasNodeDetailDataDto, { kind: 'terminal' }>
type TerminalFact =
  | Exclude<keyof CanvasNodeDetailDto, 'data' | 'terminal'>
  | `data.${keyof TerminalData}`
  | `terminal.${keyof TerminalRunDto}`

/**
 * Every fact `node get` reports for a terminal, and what a restart does with it: carried to the
 * new terminal (and how), or why not. A new field fails the type check until it is listed here,
 * so a restart cannot silently drop what the old terminal had.
 */
/** @internal */
export const restartCarriesForTests = {
  id: 'not carried: the new terminal is a new node',
  kind: 'carried: node.create kind terminal',
  title: 'carried: node.create title',
  projectId: 'carried: node.create near the old node',
  spaceId: 'carried: node.create near the old node',
  frame: 'carried: node.update frame',
  labelColor: 'carried: node.update labelColorOverride',
  status: 'not carried: the new session has its own',
  sessionId: 'not carried: the new session has its own',
  exitCode: 'not carried: reported in replaced',
  endedAt: 'not carried: reported in replaced',
  spawnedBy: 'not carried: the Worker records the caller as creator',
  lineageDepth: 'not carried: follows the creator',
  lineageStatus: 'not carried: follows the creator',
  'data.kind': 'carried: node.create kind terminal',
  'data.profileId': 'carried: node.create data.profileId',
  'data.runtimeKind': 'not carried: follows the profile and Space',
  'data.executionDirectory': 'not carried: follows the Space (same Space)',
  'data.expectedDirectory': 'not carried: follows the Space (same Space)',
  'data.endpointId': 'not carried: follows the Space (same Space)',
  'terminal.command': 'carried: node.create data.command',
  'terminal.shell': 'carried: node.create data.shell',
  'terminal.state': 'not carried: reported in replaced',
  'terminal.sessionId': 'not carried: the new session has its own',
  'terminal.exitCode': 'not carried: reported in replaced',
  'terminal.stopped': 'not carried: reported in replaced',
  'terminal.startedAt': 'not carried: the new session has its own',
  'terminal.endedAt': 'not carried: reported in replaced',
} as const satisfies Record<TerminalFact, string>

/** The terminal profile, read by field: data of another shape has none. */
const profileOf = (node: TerminalNode): string | null =>
  'profileId' in node.data && typeof node.data.profileId === 'string' ? node.data.profileId : null

/**
 * What the new terminal will run besides the command, when recorded: shown in the result and
 * the dry run, since the caller did not type them.
 */
function recordedRun(old: TerminalNode) {
  const profile = profileOf(old)
  return {
    ...(old.terminal.shell ? { shell: old.terminal.shell } : {}),
    ...(profile ? { profile } : {}),
  }
}

/** Whether the old terminal still exists; false only on a definite node.not_found. */
async function oldStillThere(ctx: CommandContext, old: TerminalNode): Promise<boolean> {
  try {
    await readTerminalNode(ctx, old.id)
    return true
  } catch (error) {
    return !(error instanceof CliError && error.code === 'node.not_found')
  }
}

/** Whether a listed terminal runs the old one's recorded command; a row without it is read. */
async function runsSameCommand(ctx: CommandContext, node: CanvasNodeSummaryDto, old: TerminalNode) {
  if (node.terminal) {
    return node.terminal.command === old.terminal.command
  }
  try {
    return (await readTerminalNode(ctx, node.id)).terminal.command === old.terminal.command
  } catch {
    return false
  }
}

/**
 * The terminal that now holds the old one's place: another terminal in its Space with its title
 * and its recorded command, other than the given ones, whoever started it (a restart cannot
 * tell another restart's terminal from a twin that was there before). A terminal that only
 * shares the title is not a holder.
 */
async function holderOfPlace(ctx: CommandContext, old: TerminalNode, mine: string | null) {
  const listed = (await ctx
    .invoke('node.list', {
      kind: 'terminal',
      ...(old.spaceId
        ? { space: { kind: 'spaceId', spaceId: old.spaceId } }
        : { projectId: old.projectId }),
    })
    .catch(() => ({ nodes: [] }))) as ListNodesResult
  const candidates = listed.nodes.filter(
    node =>
      node.id !== old.id &&
      node.id !== mine &&
      node.title === old.title &&
      node.spaceId === old.spaceId,
  )
  for (const node of candidates) {
    if (await runsSameCommand(ctx, node, old)) {
      return node
    }
  }
  return undefined
}

/**
 * The old terminal was removed before this restart could replace it: it says so (not by whom) and
 * points at the terminal now holding its place, never at the deleted node.
 * `outcome` is what this restart left behind (nothing, or its own terminal removed again).
 */
async function supersededError(
  ctx: CommandContext,
  old: TerminalNode,
  outcome: string,
  mine: string | null = null,
): Promise<CliError> {
  const now = await holderOfPlace(ctx, old, mine)
  return new CliError(
    'terminal.restart_superseded',
    1,
    `Terminal ${old.id} was removed before this restart could replace it: ${
      now
        ? `terminal ${now.id} in its Space has its title ${JSON.stringify(old.title)} and runs the same command`
        : 'no terminal with its title and command is in its place'
    }; ${outcome}.`,
    undefined,
    { reason: 'old_terminal_gone', replacedNodeId: old.id, ...(now ? { nodeId: now.id } : {}) },
    undefined,
    [now ? commandLine('opencove', 'terminal', 'get', '--node', now.id) : terminalsAround(old)],
  )
}

/**
 * Step a: stop the old terminal. The Worker finds its session through its node, so once another
 * restart has deleted the node the refusal is about a session: read again, the node tells.
 */
async function stopOld(ctx: CommandContext, old: TerminalNode): Promise<TerminalNode> {
  try {
    return await stopAndSettle(ctx, old, false)
  } catch (error) {
    if (outcomeUnknown(error) || (await oldStillThere(ctx, old))) {
      throw error
    }
    throw await supersededError(ctx, old, startedNothing(0))
  }
}

/** The terminal the Worker says already took the old one's place, from its refusal. */
function alreadyReplacedBy(error: CliError): string | undefined {
  const details = error.details as { reason?: unknown; replacedBy?: unknown } | undefined
  return details?.reason === 'already_replaced' && typeof details.replacedBy === 'string'
    ? details.replacedBy
    : undefined
}

/**
 * Another restart of the same terminal got there first: its terminal already runs the command,
 * and the Worker refused this one before starting anything. The command ran once.
 */
function restartUnderWay(old: TerminalNode, by: string, unanswered: number): CliError {
  return new CliError(
    'terminal.restart_superseded',
    1,
    `Terminal ${old.id} is already being restarted: terminal ${by} was started in its place and runs ${JSON.stringify(old.terminal.command)}; ${startedNothing(unanswered)}.`,
    `If ${old.id} is still there once that restart has ended, it was left incomplete: delete ${old.id}.`,
    { reason: 'restart_under_way', replacedNodeId: old.id, nodeId: by },
    undefined,
    [commandLine('opencove', 'terminal', 'get', '--node', by)],
  )
}

/**
 * The delete of the old terminal found it gone and `holder` (same Space, title and command) holds
 * its place, as when another restart replaced it while this one was creating its own. This
 * restart yields: it removes the terminal it just started (nothing else depends on it yet)
 * rather than leave a second copy of the command running.
 */
async function loseRace(
  ctx: CommandContext,
  old: TerminalNode,
  created: TerminalNode,
  holder: CanvasNodeSummaryDto,
): Promise<CliError> {
  try {
    await ctx.invoke('node.delete', { nodeId: created.id }, { timeoutMs: 20_000 })
  } catch (error) {
    const cause = error instanceof CliError ? ` (${error.code}: ${error.message})` : ''
    // A lost answer says nothing about whether the removal happened.
    const removal = outcomeUnknown(error)
      ? 'no answer came on whether removing it worked'
      : 'removing it failed'
    return new CliError(
      'terminal.restart_superseded',
      1,
      `Terminal ${old.id} is gone and terminal ${holder.id} in its Space has its title ${JSON.stringify(old.title)} and runs the same command; this restart's terminal ${created.id} also runs ${JSON.stringify(old.terminal.command)}: ${removal}${cause}.`,
      undefined,
      { reason: 'old_terminal_gone', replacedNodeId: old.id, nodeId: created.id, duplicate: true },
      undefined,
      [commandLine('opencove', 'node', 'delete', '--node', created.id)],
    )
  }
  return await supersededError(
    ctx,
    old,
    `this restart removed the terminal it had started (${created.id})`,
    created.id,
  )
}

/**
 * Step b: the same command, shell, profile and title as the old terminal, placed next to it.
 * `replaces` makes the Worker the judge of which restart this is: it starts nothing when another
 * terminal already took the old one's place. `attemptId` is this restart's own: asked again with
 * it, the Worker answers with the terminal this restart started instead of starting another.
 */
function restartCreateInput(old: TerminalNode, attemptId: string): CreateNodeInput {
  return {
    kind: 'terminal',
    near: { nodeId: old.id, target: 'reference-container' },
    replaces: old.id,
    attemptId,
    title: old.title,
    data: {
      shell: old.terminal.shell ?? null,
      command: old.terminal.command,
      profileId: profileOf(old),
    },
  }
}

/** `terminal run` with the same command, shell and profile, next to the old terminal. */
function runAgainCommand(old: TerminalNode): string {
  const shell = old.terminal.shell
  const profile = profileOf(old)
  return commandLine(
    'opencove',
    'terminal',
    'run',
    String(old.terminal.command),
    '--near',
    old.id,
    '--title',
    old.title,
    ...(shell ? ['--shell', shell] : []),
    ...(profile ? ['--profile', profile] : []),
  )
}

/**
 * Why step b started no terminal of this restart, or that it is not known. Only a Worker's own
 * refusal, with every request of this restart answered, says that nothing was started and
 * offers to run the command again.
 */
async function creationFailure(
  ctx: CommandContext,
  old: TerminalNode,
  error: unknown,
  unanswered: number,
  wasRunning: boolean,
): Promise<unknown> {
  if (!(error instanceof CliError)) {
    return error
  }
  if (outcomeUnknown(error)) {
    return unknownCreation(error, old, wasRunning)
  }
  const replacedBy = alreadyReplacedBy(error)
  if (replacedBy) {
    return restartUnderWay(old, replacedBy, unanswered)
  }
  if (!(await oldStillThere(ctx, old))) {
    return await supersededError(ctx, old, startedNothing(unanswered))
  }
  const oldState = `The old terminal ${old.id} was ${wasRunning ? 'stopped and is ' : ''}still there`
  if (unanswered > 0) {
    // The Worker refused the request asked again; an earlier one of it got no answer.
    return withMessage(
      error,
      `${error.message} ${oldState}; an earlier request of this restart got no answer, so it is not known whether it started a terminal.`,
      readTerminalsFirst(old),
      [terminalsAround(old)],
    )
  }
  return withMessage(
    error,
    `${error.message} ${oldState}; no new terminal was started.`,
    undefined,
    [runAgainCommand(old)],
  )
}

/**
 * Step d: the old frame and label color, or where `--near` put it when the layout guard refuses
 * the move (the color is then set alone).
 */
async function takePlace(ctx: CommandContext, created: TerminalNode, old: TerminalNode) {
  const color = old.labelColor ? { labelColorOverride: old.labelColor } : {}
  const update = async (fields: { frame?: CanvasNodeFrameDto; labelColorOverride?: string }) =>
    (await ctx.invoke(
      'node.update',
      { kind: 'terminal', nodeId: created.id, ...fields },
      { timeoutMs: 20_000 },
    )) as UpdateNodeResult
  try {
    const updated = await update({ frame: old.frame, ...color })
    return { revision: updated.revision, warnings: updated.warnings ?? [] }
  } catch (error) {
    if (!(error instanceof CliError && error.code.startsWith('layout.'))) {
      throw error
    }
    const colored = old.labelColor ? await update(color) : null
    return { revision: colored?.revision, warnings: ['kept_near'] }
  }
}

/**
 * `terminal restart` does what a careful agent does by hand, composed from guarded operations
 * that already exist: stop the old terminal (so a port or lock it holds is free), start its
 * command in a new terminal next to it, delete the old one, and move the new one into its frame.
 * A terminal's window binds its session, so the same node cannot get a new one. A step that fails
 * is reported with what already happened; nothing is rolled back by guessing.
 */
async function restart(ctx: CommandContext) {
  const o = ctx.options
  // The run record ships with terminal.send: an older Worker fails here, before any change.
  await requireWorkerOperation(ctx.invoke, 'terminal.send')
  const old = await readTerminalNode(ctx, String(o.node))
  const { command } = old.terminal
  if (!command) {
    throw noCommand(old)
  }
  if (await deletePreflight(ctx, old)) {
    throw selfRefusal(old)
  }
  const title = old.title
  if (o['dry-run'] === true) {
    // The new terminal does not exist yet: node is the old one, whose place it would take; cwd is
    // where the new one would start, which is the old one's only while it stayed in its Space.
    const place = await newTerminalPlace(ctx, old)
    const workers = await changedWorkers(ctx, place, placeOf(old))
    const replaced = replacedFacts(old, await outputTail(ctx, old))
    return {
      changed: true,
      dryRun: true,
      ...terminalResult(old),
      ...recordedRun(old),
      cwd: place.cwd,
      ...(workers ? { worker: workers.worker } : {}),
      replaced: { ...replaced, ...(workers ? { worker: workers.replaced } : {}) },
      warnings: [
        ...(cwdDiffers(place, placeOf(old)) ? ['cwd_changes'] : []),
        ...(workers ? ['worker_changes'] : []),
      ],
    }
  }
  const wasRunning = old.terminal.state === 'running' && !!old.terminal.sessionId
  const ended = wasRunning ? await stopOld(ctx, old) : old
  const replaced = replacedFacts(ended, await outputTail(ctx, ended))
  const warnings: string[] = []
  // One attempt per restart: a creation asked again after a lost answer is the same request.
  const creation = await createReplacement(ctx, restartCreateInput(old, randomUUID()))
  if (!creation.ok) {
    throw await creationFailure(ctx, old, creation.error, creation.unanswered, wasRunning)
  }
  const created = asTerminalNode(creation.result.node)
  const pushed = creation.result.pushed ?? []
  warnings.push(...(creation.result.warnings ?? []))
  let removedMeanwhile = false
  try {
    const deleted = (await ctx.invoke(
      'node.delete',
      { nodeId: old.id },
      { timeoutMs: 20_000 },
    )) as DeleteNodeResult
    warnings.push(...(deleted.warnings ?? []))
  } catch (error) {
    const cause = error instanceof CliError ? error : null
    if (cause?.code === 'node.not_found') {
      // Order stays create, then delete: a terminal always holds the place, and the loser cleans
      // up. Without another holder, this restart's terminal stays, so the command still runs.
      const holder = await holderOfPlace(ctx, old, created.id)
      if (holder) {
        throw await loseRace(ctx, old, created, holder)
      }
      removedMeanwhile = true
      warnings.push('old_removed_meanwhile')
    } else if (await oldStillThere(ctx, old)) {
      // A lost answer: the delete may still be applied, so it is not called failed.
      const notDeleted = outcomeUnknown(error)
        ? `no answer came on whether the old terminal ${old.id} was deleted${cause ? ` (${cause.code}: ${cause.message})` : ''}: it was still there when read again, and the new one keeps running`
        : `the old terminal ${old.id} was not deleted${cause ? ` (${cause.code}: ${cause.message})` : ''}: both exist and the new one keeps running`
      throw new CliError(
        'terminal.restart_incomplete',
        1,
        `Started ${created.id}, but ${notDeleted}.`,
        undefined,
        {
          reason: 'old_not_deleted',
          nodeId: created.id,
          replacedNodeId: old.id,
          ...(cause ? { cause: { code: cause.code, details: cause.details } } : {}),
        },
        error instanceof Error ? error.message : String(error),
        [commandLine('opencove', 'node', 'delete', '--node', old.id)],
      )
    }
    // Otherwise the old terminal is gone (the delete's reply may have been lost): take its place.
  }
  const placed = await takePlace(ctx, created, old)
  warnings.push(...placed.warnings)
  const cwd = terminalCwd(created)
  const workers = await changedWorkers(ctx, placeOf(created), placeOf(old))
  if (workers) {
    warnings.push('worker_changed')
    ctx.io.stderr.write(
      `Notice: ${created.id} runs on Worker ${JSON.stringify(workers.worker.displayName)}; the old terminal ran on ${JSON.stringify(workers.replaced.displayName)}.\n`,
    )
  }
  if (cwdDiffers(placeOf(created), placeOf(ended))) {
    warnings.push('cwd_changed')
    ctx.io.stderr.write(
      `Notice: ${created.id} runs in ${JSON.stringify(cwd)}; the old terminal ran in ${JSON.stringify(replaced.cwd)}.\n`,
    )
  }
  if (removedMeanwhile) {
    ctx.io.stderr.write(
      `Notice: the old terminal ${old.id} was removed by someone else meanwhile; ${created.id} took its place.\n`,
    )
  }
  if (o.quiet !== true) {
    ctx.io.stderr.write(
      `Restarted ${JSON.stringify(title)}: ${JSON.stringify(command)} runs again in new terminal ${created.id}, which took the place of ${old.id}.\n`,
    )
  }
  // The shape terminal run returns, plus what was replaced.
  const result = {
    changed: true,
    ...(placed.revision !== undefined ? { revision: placed.revision } : {}),
    ...terminalResult(created),
    command,
    ...recordedRun(old),
    cwd,
    ...(workers ? { worker: workers.worker } : {}),
    replaced: { ...replaced, ...(workers ? { worker: workers.replaced } : {}) },
    pushed,
  }
  const untilText = o.until as string | undefined
  if (!o.wait && untilText === undefined) {
    return { ...result, warnings }
  }
  // The same wait as terminal run, on the new terminal; output counts from its start.
  const until = parseTerminalUntil(untilText)
  const waited = await waitForTerminal(ctx, created, {
    until,
    timeoutMs: o.timeout === undefined ? DEFAULT_TERMINAL_WAIT_MS : Number(o.timeout),
    resumeCommand: terminalWaitCommand(created.id, untilText),
    announce: true,
  })
  reportCommandExit(ctx, waited, command ?? created.title)
  const { node: _node, command: _command, ...facts } = waited
  const waitWarnings = 'warnings' in waited && Array.isArray(waited.warnings) ? waited.warnings : []
  return {
    ...result,
    ...facts,
    ...(until.kind === 'exit' && !('outputTail' in facts) ? { outputTail: [] } : {}),
    warnings: [...warnings, ...waitWarnings],
  }
}

/** What the real run would do, for the one dry-run sentence: the command is named before it runs. */
function restartClause(value: unknown): string | undefined {
  const result = value as {
    node?: { title?: string }
    state?: string
    command?: string | null
    shell?: string
    cwd?: string | null
    worker?: RestartWorker
    replaced?: { cwd?: string | null; worker?: RestartWorker }
    warnings?: string[]
  }
  if (!result.node?.title || !result.command) {
    return undefined
  }
  const terminal = `terminal ${JSON.stringify(result.node.title)}`
  // A recorded shell is not the default: named, since the caller did not type it.
  const shell = result.shell ? ` in shell ${JSON.stringify(result.shell)}` : ''
  const again = `run ${JSON.stringify(result.command)}${shell} again in a new terminal that takes`
  // The terminal was moved to a Space of another directory or computer: the command would run there.
  const moved = [
    result.warnings?.includes('cwd_changes')
      ? `, in ${JSON.stringify(result.cwd)} (it ran in ${JSON.stringify(result.replaced?.cwd)})`
      : '',
    result.worker
      ? `, on Worker ${JSON.stringify(result.worker.displayName)} (it ran on ${JSON.stringify(result.replaced?.worker?.displayName)})`
      : '',
  ].join('')
  return result.state === 'running'
    ? `would stop ${terminal} and ${again} its place${moved}`
    : `would ${again} the place of ${terminal}${moved}`
}

export const terminalRestartCommand = defineCommand({
  path: ['terminal', 'restart'],
  summary: 'Run a terminal’s command again in a new terminal that takes its place',
  description:
    'Stops it, then deletes it: its ID is gone, node.id is the new one. Same title, Space, frame, color, shell. Not your own terminal. Waits as terminal run.',
  connect: true,
  mutation: true,
  operation: 'node.get',
  quietIdPath: 'node.id',
  options: {
    node: { type: 'string', valueName: 'selector', required: true, description: 'Target terminal' },
    wait: { type: 'boolean', description: 'Wait for the exit' },
    until: {
      type: 'string',
      valueName: 'condition',
      description: 'exit, output:<regex> or quiet:<duration>',
    },
    timeout: { type: 'number', valueName: 'duration', description: 'Wait budget' },
    'dry-run': { type: 'boolean', description: 'Report what would change without writing' },
  },
  examples: ['opencove terminal restart "Dev server" --until output:ready'],
  dryRunClause: restartClause,
  render: declaredOutput(
    [
      'changed',
      'node',
      'replaced',
      'node.id',
      'node.title',
      'node.projectId',
      'node.spaceId',
      'sessionId',
      'state',
      'exitCode',
      'stopped',
      'startedAt',
      'endedAt',
      'command',
      'cwd',
      'worker',
      'replaced.nodeId',
      'replaced.state',
      'replaced.stopped',
      'replaced.exitCode',
      'replaced.outputTail',
      'replaced.cwd',
      'replaced.worker',
      'revision',
      'outputTail',
      'matched',
      'reason',
      'pushed',
      'warnings',
      'dryRun',
      'shell',
      'profile',
    ],
    {
      changed: true,
      node: { id: 'node-456', title: 'Dev server' },
      replaced: { nodeId: 'node-123', state: 'exited', exitCode: null, outputTail: ['up'] },
      warnings: [],
    },
  ),
  buildInput: ({ options: o }) => {
    if (o.until !== undefined) {
      parseTerminalUntil(o.until)
    }
    if (o.timeout !== undefined && !o.wait && o.until === undefined) {
      usage('--timeout requires --wait or --until.')
    }
    if (o['dry-run'] && (o.wait || o.until !== undefined)) {
      usage('--dry-run starts nothing to wait for: drop --wait/--until.')
    }
    return { nodeId: o.node }
  },
  exitCode: result => {
    const value = result as { outputTail?: unknown; matched?: unknown; dryRun?: unknown }
    return value.dryRun || (value.outputTail === undefined && value.matched === undefined)
      ? 0
      : terminalWaitExitCode(result)
  },
  execute: restart,
})
