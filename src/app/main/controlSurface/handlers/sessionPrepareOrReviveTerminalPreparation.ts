import type { PersistenceStore } from '../../../../platform/persistence/sqlite/PersistenceStore'
import type { PreparedRuntimeNodeResult } from '../../../../shared/contracts/dto'
import { OpenCoveAppError } from '../../../../shared/errors/appError'
import { isRemoteNodeWorkerBinding } from '../../../../shared/types/nodeWorkerBinding'
import type { ControlSurface } from '../controlSurface'
import type { ControlSurfaceContext } from '../types'
import type { ControlSurfacePtyRuntime } from './sessionPtyRuntime'
import { normalizeOptionalString } from './sessionLaunchPayloadSupport'
import {
  formatRecoverableError,
  remoteNodeNotStarted,
  resolveNodeProfileId,
  resolveNodeRuntimeKind,
  resolvePreparedScrollback,
  resolveTerminalRecoveryCwd,
  toPreparedNodeResult,
  type NormalizedPersistedNode,
  type NormalizedPersistedSpace,
  type NormalizedPersistedWorkspace,
} from './sessionPrepareOrReviveShared'
import { resolveNodeInitialPtyGeometry } from './sessionPrepareOrReviveGeometry'
import {
  resolvePrepareOrReviveLaunchContext,
  spawnFallbackTerminal,
} from './sessionPrepareOrReviveTerminalSpawn'
import { reenterTerminalAgent } from './sessionPrepareOrReviveTerminalAgent'

export async function prepareTerminalNode(options: {
  controlSurface: ControlSurface
  ctx: ControlSurfaceContext
  ptyRuntime: Pick<ControlSurfacePtyRuntime, 'waitForShellReady' | 'write'>
  store: PersistenceStore
  workspace: NormalizedPersistedWorkspace
  node: NormalizedPersistedNode
  space: NormalizedPersistedSpace | null
  settings: Parameters<typeof resolveNodeInitialPtyGeometry>[1]
}): Promise<PreparedRuntimeNodeResult> {
  const cwd = resolveTerminalRecoveryCwd(options.node, options.workspace.path)
  // The prepare result reports exactly this size, so xterm starts in agreement with the PTY (#905).
  const spawnGeometry = resolveNodeInitialPtyGeometry(options.node, options.settings)
  const scrollback = await resolvePreparedScrollback({ store: options.store, node: options.node })
  const launchContext = await resolvePrepareOrReviveLaunchContext({
    controlSurface: options.controlSurface,
    ctx: options.ctx,
    workspace: options.workspace,
    node: options.node,
    space: options.space,
    cwd,
  })
  if (launchContext.resolution === 'outside_mount') {
    // The Worker may be fine: reconnecting cannot help, so no Worker binding is written, nothing
    // starts, and the window says why (no Retry).
    return toPreparedNodeResult(options.node, {
      recoveryState: 'fallback_terminal',
      sessionId: '',
      isLiveSessionReattach: false,
      profileId: resolveNodeProfileId(options.node),
      runtimeKind: resolveNodeRuntimeKind(options.node),
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      recoveryIssue: launchContext.reason,
      scrollback,
      terminalGeometry: options.node.terminalGeometry,
      workerBinding: options.node.workerBinding,
      executionDirectory: normalizeOptionalString(options.node.executionDirectory),
      expectedDirectory: normalizeOptionalString(options.node.expectedDirectory),
      agent: null,
    })
  }
  if (launchContext.resolution === 'unresolved_remote') {
    return toPreparedNodeResult(options.node, {
      recoveryState: 'fallback_terminal',
      sessionId: '',
      isLiveSessionReattach: false,
      profileId: resolveNodeProfileId(options.node),
      runtimeKind: resolveNodeRuntimeKind(options.node),
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      recoveryIssue: 'remote_worker_unavailable',
      scrollback,
      terminalGeometry: options.node.terminalGeometry,
      workerBinding: launchContext.workerBinding,
      executionDirectory: normalizeOptionalString(options.node.executionDirectory),
      expectedDirectory: normalizeOptionalString(options.node.expectedDirectory),
      agent: null,
    })
  }

  try {
    const spawned = await spawnFallbackTerminal({
      controlSurface: options.controlSurface,
      ctx: options.ctx,
      workspace: options.workspace,
      node: options.node,
      space: options.space,
      cwd,
      profileId: resolveNodeProfileId(options.node),
      geometry: spawnGeometry,
      launchContext,
    })
    await reenterTerminalAgent({
      node: options.node,
      sessionId: spawned.sessionId,
      ptyRuntime: options.ptyRuntime,
    })

    return toPreparedNodeResult(options.node, {
      recoveryState: 'restarted',
      sessionId: spawned.sessionId,
      isLiveSessionReattach: false,
      profileId: spawned.profileId ?? resolveNodeProfileId(options.node),
      runtimeKind: spawned.runtimeKind ?? resolveNodeRuntimeKind(options.node),
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      lastError: null,
      scrollback,
      terminalGeometry: spawnGeometry,
      workerBinding: spawned.workerBinding,
      executionDirectory: spawned.cwd,
      expectedDirectory: spawned.cwd,
      agent: null,
    })
  } catch (error) {
    const remoteUnavailable = isRemoteNodeWorkerBinding(launchContext.workerBinding)
    // An unapproved folder is a state to act on, not a launch failure to log: the window offers
    // Approve folder and Retry, and the node starts once the folder is approved (#427).
    const approvedPathRequired =
      !remoteUnavailable &&
      error instanceof OpenCoveAppError &&
      error.code === 'common.approved_path_required'
    return toPreparedNodeResult(options.node, {
      recoveryState: remoteUnavailable ? 'fallback_terminal' : 'restarted',
      sessionId: '',
      isLiveSessionReattach: false,
      profileId: resolveNodeProfileId(options.node),
      runtimeKind: resolveNodeRuntimeKind(options.node),
      status: null,
      startedAt: null,
      endedAt: null,
      exitCode: null,
      ...(remoteUnavailable
        ? remoteNodeNotStarted(error)
        : {
            lastError: approvedPathRequired
              ? null
              : formatRecoverableError('Terminal launch failed', error),
            recoveryIssue: approvedPathRequired ? 'approved_path_required' : null,
          }),
      scrollback,
      terminalGeometry: options.node.terminalGeometry,
      workerBinding: launchContext.workerBinding,
      // The refused folder is named so the window shows, and approves, exactly it.
      executionDirectory: approvedPathRequired
        ? launchContext.workingDirectory
        : normalizeOptionalString(options.node.executionDirectory),
      expectedDirectory: normalizeOptionalString(options.node.expectedDirectory),
      agent: null,
    })
  }
}
