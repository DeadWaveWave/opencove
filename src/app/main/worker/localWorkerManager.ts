import { terminalEnvironment } from '../../../shared/runtime/terminalEnvironment.mjs'
import {
  inspectWorkerProcess,
  legacyWorkerBlocksAcquisition,
} from '../../../platform/process/workerProcessIdentity'
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import type { Readable } from 'node:stream'
import type { WorkerConnectionInfoDto, WorkerStatusResult } from '../../../shared/contracts/dto'
import { resolveControlSurfaceConnectionInfoFromUserData } from '../controlSurface/remote/resolveControlSurfaceConnectionInfo'
import { WORKER_CONTROL_SURFACE_CONNECTION_FILE } from '../../../shared/constants/controlSurface'
import { resolvePackagedWorkerScriptPath } from '../../../shared/runtime/opencoveRuntimePaths'
import { removeConnectionFile } from '../controlSurface/http/connectionFile'
import {
  isWorkerPidPossiblyAlive,
  readWorkerLockMetadata,
} from '../../../platform/process/workerSingleInstanceLockFile'
import { withProfileOwnerLock } from './profileOwnerGate'
import { createAppError } from '../../../shared/errors/appError'
import { assertSupportedWorkerVersion } from '../../../shared/compat/peerVersion'
import {
  isReusableLocalWorkerConnection,
  resolveLocalWorkerReusePolicy,
} from './localWorkerCompatibility'
import { parseWorkerReadyPayload } from './workerReadyPayload'
import { LOCAL_WORKER_READY_TIMEOUT_MS } from './localWorkerReadyTimeout'
import { LocalWorkerStartError, formatStartAttemptLine } from './localWorkerStartAttempt'
import { readRuntimeAppVersion } from '../controlSurface/runtimeAppVersion'
import {
  buildLocalWorkerSpawnArgs,
  isTruthyEnv,
  resolveForwardedLocalWorkerDiagnosticsEnv,
} from './localWorkerSpawn'
import { LOCAL_WORKER_STOP_TIMEOUT_MS } from '../../../shared/runtime/controlSurfaceShutdown'
import { WORKER_PARENT_SHUTDOWN } from '../../../shared/runtime/workerParentShutdown'
import {
  resolveWorkerStopMethod,
  type WorkerStopMethod,
  type WorkerStopMode,
} from './localWorkerStop'
import { resolveLocalWorkerWebUiUrl } from './localWorkerWebUiUrl'
export { buildLocalWorkerSpawnArgs, isTruthyEnv, resolveForwardedLocalWorkerDiagnosticsEnv }
function resolveWorkerScriptPath(): string {
  if (app.isPackaged) {
    return resolvePackagedWorkerScriptPath(process.resourcesPath)
  }

  return resolve(app.getAppPath(), 'out', 'main', 'worker.js')
}

function toDto(info: {
  version: number
  pid: number
  hostname: string
  port: number
  token: string
  createdAt: string
  appVersion: string | null
  startedBy?: 'cli' | 'desktop' | 'managed'
}): WorkerConnectionInfoDto {
  return {
    version: info.version,
    pid: info.pid,
    hostname: info.hostname,
    port: info.port,
    token: info.token,
    createdAt: info.createdAt,
    appVersion: info.appVersion,
    ...(info.startedBy ? { startedBy: info.startedBy } : {}),
  }
}

async function resolveConnectionFromUserData(options?: {
  requireLivePid?: boolean
}): Promise<WorkerConnectionInfoDto | null> {
  const info = await resolveControlSurfaceConnectionInfoFromUserData({
    userDataPath: app.getPath('userData'),
    fileName: WORKER_CONTROL_SURFACE_CONNECTION_FILE,
    requireLivePid: options?.requireLivePid,
  })

  return info ? toDto(info) : null
}

// stdin is ignored; on Windows there is a fourth, IPC, stdio entry (see `spawnWorkerChild`).
type WorkerChildProcess = ChildProcess & { stdout: Readable; stderr: Readable }

let activeWorkerChild: WorkerChildProcess | null = null
// True from the moment the active child's ready payload is parsed until it exits or is replaced.
let activeWorkerChildReady = false
let startLocalWorkerPromise: Promise<WorkerStatusResult> | null = null
let localWorkerShutdownRequested = false
/** The end of what each child wrote to stderr, for the one who has to say why it did not start. */
const workerOutputTails = new WeakMap<WorkerChildProcess, string>()
const WORKER_OUTPUT_TAIL_CHARS = 4_000

function stoppedWorkerStatus(): WorkerStatusResult {
  return { status: 'stopped', connection: null }
}

/** A live Worker that is too old is refused, never replaced: its sessions go on. */
function otherRunningWorker(connection: WorkerConnectionInfoDto): WorkerStatusResult {
  assertSupportedWorkerVersion(null, connection.appVersion)
  return { status: 'running', connection }
}

export function beginLocalWorkerShutdown(): void {
  localWorkerShutdownRequested = true
}

function childHasExited(child: WorkerChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

function killWorkerChild(child: WorkerChildProcess, signal: 'SIGTERM' | 'SIGKILL'): void {
  try {
    child.kill(signal)
  } catch {
    child.kill()
  }
}

async function stopChild(child: WorkerChildProcess, method: WorkerStopMethod): Promise<void> {
  if (child.killed || childHasExited(child)) {
    return
  }

  await new Promise<void>(resolvePromise => {
    // `terminate` has nothing to wait for: it is the final step, not a request.
    const timeout =
      method === 'terminate'
        ? null
        : setTimeout(() => killWorkerChild(child, 'SIGKILL'), LOCAL_WORKER_STOP_TIMEOUT_MS)

    child.once('exit', () => {
      if (timeout) {
        clearTimeout(timeout)
      }
      resolvePromise()
    })

    if (method === 'ipc-request') {
      // Windows has no cooperative signal: `kill()` is TerminateProcess. The Worker turns this
      // message into the same drain SIGTERM starts elsewhere (`workerParentShutdown`).
      try {
        child.send({ type: WORKER_PARENT_SHUTDOWN }, error => {
          if (error) {
            child.kill()
          }
        })
      } catch {
        child.kill()
      }
      return
    }

    killWorkerChild(child, 'SIGTERM')
  })
}

export type LocalWorkerRepairOutcome = { status: 'safe' } | { status: 'external_owner' }

export async function repairStaleLocalWorkerFiles(
  userDataPath: string,
  stalePid?: number | null,
): Promise<LocalWorkerRepairOutcome> {
  // Serialize cleanup against publication by a new owner, including repair(null), and against
  // main's own offline write, through the profile's in-process gate.
  const result = await withProfileOwnerLock(userDataPath, async () => {
    const metadata = await readWorkerLockMetadata(userDataPath)
    const connection = await resolveControlSurfaceConnectionInfoFromUserData({
      userDataPath,
      fileName: WORKER_CONTROL_SURFACE_CONNECTION_FILE,
      requireLivePid: false,
    })
    // @compat legacy-worker-process-identity
    if (await legacyWorkerBlocksAcquisition(metadata, userDataPath)) {
      return { status: 'external_owner' } as const
    }
    const pids = [...new Set([stalePid, connection?.pid])].filter(
      (pid): pid is number => typeof pid === 'number',
    )
    const identities = await Promise.all(
      pids.map(pid =>
        metadata?.instanceId && metadata.pid === pid
          ? Promise.resolve('unrelated' as const)
          : inspectWorkerProcess(pid, userDataPath),
      ),
    )
    if (identities.some(identity => identity === 'worker' || identity === 'unknown')) {
      return { status: 'external_owner' } as const
    }
    // A reused live PID is not an owner, but is also not permission to delete discovery.
    if (connection && !isWorkerPidPossiblyAlive(connection.pid)) {
      await removeConnectionFile(userDataPath, WORKER_CONTROL_SURFACE_CONNECTION_FILE)
    }
    return { status: 'safe' } as const
  })
  return result.status === 'busy' ? { status: 'external_owner' } : result.value
}

async function requireSafeWorkerRepair(
  userDataPath: string,
  stalePid?: number | null,
): Promise<void> {
  if ((await repairStaleLocalWorkerFiles(userDataPath, stalePid)).status === 'external_owner') {
    throw createAppError('worker.external_owner_unreachable')
  }
}

export type OwnedLocalWorkerConfigurationState =
  | { state: 'absent'; connection: null }
  | { state: 'external'; connection: WorkerConnectionInfoDto }
  | { state: 'starting'; connection: null }
  | { state: 'ready'; connection: WorkerConnectionInfoDto }
  | { state: 'unreachable'; connection: WorkerConnectionInfoDto }

export async function resolveOwnedLocalWorkerConfigurationState(): Promise<OwnedLocalWorkerConfigurationState> {
  const connection = await resolveConnectionFromUserData({ requireLivePid: true })
  if (!connection) {
    return startLocalWorkerPromise || hasOwnedLocalWorkerProcess()
      ? { state: 'starting', connection: null }
      : { state: 'absent', connection: null }
  }
  if (connection.startedBy !== 'desktop') {
    return { state: 'external', connection }
  }
  const policy = resolveLocalWorkerReusePolicy(connection, { launcherStartedBy: 'desktop' })
  if (!policy.canReuse) {
    return { state: 'unreachable', connection }
  }
  return (await isReusableLocalWorkerConnection(connection))
    ? { state: 'ready', connection }
    : { state: 'unreachable', connection }
}

export async function getLocalWorkerStatus(): Promise<WorkerStatusResult> {
  const connection = await resolveConnectionFromUserData()
  if (!connection) {
    return { status: 'stopped', connection: null }
  }

  if (!(await isReusableLocalWorkerConnection(connection))) {
    return { status: 'stopped', connection: null }
  }

  // Only a CLI-started Worker can legitimately outlive an upgrade; Desktop restarts its own.
  const desktopAppVersion = readRuntimeAppVersion()
  return desktopAppVersion !== null &&
    connection.startedBy === 'cli' &&
    connection.appVersion !== desktopAppVersion
    ? {
        status: 'running',
        connection,
        versionSkew: { workerAppVersion: connection.appVersion, desktopAppVersion },
      }
    : { status: 'running', connection }
}

export function hasOwnedLocalWorkerProcess(): boolean {
  return activeWorkerChild !== null && !childHasExited(activeWorkerChild)
}

/**
 * `graceful` (the default, used by quit and by Settings) lets the Worker drain on every platform.
 * `abort` unwinds a start attempt that failed: the Worker has nothing worth draining, so Windows
 * ends it at once instead of waiting for a request it may never answer.
 */
export async function stopOwnedLocalWorker(
  options: { mode?: WorkerStopMode } = {},
): Promise<boolean> {
  const child = activeWorkerChild
  const ready = activeWorkerChildReady
  activeWorkerChild = null
  activeWorkerChildReady = false

  if (!child) {
    return false
  }

  if (childHasExited(child)) {
    return true
  }

  await stopChild(
    child,
    resolveWorkerStopMethod({
      platform: process.platform,
      mode: options.mode ?? 'graceful',
      ready,
      ipcConnected: child.connected,
    }),
  )
  return true
}

async function waitForExistingWorkerConnection(
  timeoutMs: number,
): Promise<WorkerConnectionInfoDto | null> {
  const deadlineMs = Date.now() + timeoutMs

  const poll = async (): Promise<WorkerConnectionInfoDto | null> => {
    const connection = await resolveConnectionFromUserData({ requireLivePid: false })
    if (connection && (await isReusableLocalWorkerConnection(connection))) {
      return connection
    }

    if (Date.now() >= deadlineMs) {
      return null
    }

    await new Promise<void>(resolvePromise => {
      setTimeout(resolvePromise, 150).unref()
    })

    return await poll()
  }

  return await poll()
}

function spawnWorkerChild(args: string[], userDataPath: string): WorkerChildProcess {
  const child = spawn(process.execPath, args, {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      [terminalEnvironment.userDataDir]: userDataPath,
      ...(isTruthyEnv(process.env['OPENCOVE_DEV_USE_SHARED_USER_DATA'])
        ? { OPENCOVE_DEV_USE_SHARED_USER_DATA: '1' }
        : {}),
      ...resolveForwardedLocalWorkerDiagnosticsEnv(),
    },
    // Windows cannot signal a process: the IPC channel carries the stop request (PR7).
    stdio:
      process.platform === 'win32' ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }) as WorkerChildProcess

  activeWorkerChild = child
  activeWorkerChildReady = false
  child.once('exit', () => {
    if (activeWorkerChild === child) {
      activeWorkerChild = null
      activeWorkerChildReady = false
    }
  })

  child.stderr.on('data', chunk => {
    process.stderr.write(chunk)
    const output = `${workerOutputTails.get(child) ?? ''}${String(chunk)}`
    workerOutputTails.set(child, output.slice(-WORKER_OUTPUT_TAIL_CHARS))
  })

  return child
}

async function waitForWorkerReadyPayload(
  child: WorkerChildProcess,
): Promise<WorkerConnectionInfoDto> {
  const readWorkerOutput = (): string => workerOutputTails.get(child) ?? ''
  return await new Promise<WorkerConnectionInfoDto>((resolvePromise, rejectPromise) => {
    const rl = createInterface({ input: child.stdout })
    // Closing readline pauses its input. Continue draining after the private ready handshake:
    // an unread stdout pipe can block the Worker (including health checks) when it logs.
    rl.once('close', () => child.stdout.resume())
    let settled = false

    const timeout = setTimeout(() => {
      if (settled) {
        return
      }

      settled = true
      rl.close()
      rejectPromise(
        new LocalWorkerStartError('timeout', 'Timed out waiting for worker ready payload', {
          readWorkerOutput,
        }),
      )
    }, LOCAL_WORKER_READY_TIMEOUT_MS)

    const resolveReady = (info: WorkerConnectionInfoDto): void => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timeout)
      rl.close()
      resolvePromise(info)
    }

    const rejectReady = (error: Error): void => {
      if (settled) {
        return
      }

      settled = true
      clearTimeout(timeout)
      rl.close()
      rejectPromise(error)
    }

    rl.on('line', line => {
      try {
        const parsed = JSON.parse(line) as unknown
        const info = parseWorkerReadyPayload(parsed)
        if (!info) {
          return
        }

        resolveReady(info)
      } catch {
        // ignore non-JSON output
      }
    })

    // The system refused to start the process: there is no exit event then.
    child.once('error', rejectReady)
    child.once('exit', code => {
      rejectReady(
        new LocalWorkerStartError('exited', `Worker exited before ready (code=${code ?? 1})`, {
          exitCode: code ?? 1,
          readWorkerOutput,
        }),
      )
    })
  })
}

interface LiveWorkerConnection {
  info: WorkerConnectionInfoDto
  spawnToReadyMs: number
  healthMs: number
}

async function spawnWorkerAndWaitForLiveConnection(
  args: string[],
  userDataPath: string,
): Promise<LiveWorkerConnection> {
  const spawnedAtMs = Date.now()
  const child = spawnWorkerChild(args, userDataPath)
  const info = await waitForWorkerReadyPayload(child)
  if (activeWorkerChild === child) {
    activeWorkerChildReady = true
  }
  const readyAtMs = Date.now()
  const spawnToReadyMs = readyAtMs - spawnedAtMs

  const reachable = await isReusableLocalWorkerConnection(info)
  const healthMs = Date.now() - readyAtMs
  if (!reachable) {
    await stopOwnedLocalWorker({ mode: 'abort' }).catch(() => undefined)
    await requireSafeWorkerRepair(userDataPath, null)
    throw new LocalWorkerStartError(
      'unreachable',
      'Worker ready payload endpoint is not reachable',
      {
        spawnToReadyMs,
        healthMs,
      },
    )
  }

  return { info, spawnToReadyMs, healthMs }
}

function writeStartAttemptLine(line: Parameters<typeof formatStartAttemptLine>[0]): void {
  process.stderr.write(formatStartAttemptLine(line))
}

// One attempt, one line: the outcome is written where it is known, before any recovery or retry
// can replace it (#722).
async function runStartAttempt(
  attempt: number,
  args: string[],
  userDataPath: string,
): Promise<WorkerConnectionInfoDto> {
  const attemptStartedAtMs = Date.now()
  try {
    const live = await spawnWorkerAndWaitForLiveConnection(args, userDataPath)
    writeStartAttemptLine({
      kind: 'ready',
      attempt,
      spawnToReadyMs: live.spawnToReadyMs,
      healthMs: live.healthMs,
    })
    return live.info
  } catch (error) {
    writeStartAttemptLine({
      kind: 'failed',
      attempt,
      error,
      elapsedSinceSpawnMs: Date.now() - attemptStartedAtMs,
    })
    throw error
  }
}

async function recoverAfterFailedWorkerStart(
  userDataPath: string,
): Promise<WorkerConnectionInfoDto | null> {
  await stopOwnedLocalWorker({ mode: 'abort' }).catch(() => undefined)

  const racedConnection = await waitForExistingWorkerConnection(1_500)
  if (racedConnection) {
    return racedConnection
  }

  await requireSafeWorkerRepair(userDataPath, null)
  return null
}

async function startLocalWorkerInternal(): Promise<WorkerStatusResult> {
  if (localWorkerShutdownRequested) {
    return stoppedWorkerStatus()
  }
  const userDataPath = app.getPath('userData')
  const existing = await resolveConnectionFromUserData({ requireLivePid: false })
  if (existing) {
    // The ChildProcess owns liveness after startup. A brief health-probe timeout under load
    // is not evidence of process death and must not kill the Worker's live terminal sessions.
    if (
      activeWorkerChild?.pid === existing.pid &&
      !childHasExited(activeWorkerChild) &&
      resolveLocalWorkerReusePolicy(existing).canReuse
    ) {
      return { status: 'running', connection: existing }
    }
    if (await isReusableLocalWorkerConnection(existing)) {
      return otherRunningWorker(existing)
    }

    await requireSafeWorkerRepair(userDataPath, existing.pid)
  }

  await requireSafeWorkerRepair(userDataPath)

  const workerScriptPath = resolveWorkerScriptPath()
  if (!existsSync(workerScriptPath)) {
    throw new Error(
      `Local worker entry is missing: ${workerScriptPath}. Run \`pnpm build\` once before using Worker/Web UI in dev.`,
    )
  }

  const appVersion = readRuntimeAppVersion()
  const args = buildLocalWorkerSpawnArgs({
    workerScriptPath,
    userDataPath,
    parentPid: process.pid,
    bindHostname: '127.0.0.1',
    advertiseHostname: '127.0.0.1',
    port: 0,
    enableWebUi: false,
    webUiPasswordHash: null,
    appVersion,
  })

  if (localWorkerShutdownRequested) {
    return stoppedWorkerStatus()
  }

  try {
    const info = await runStartAttempt(1, args, userDataPath)
    if (localWorkerShutdownRequested) {
      // A Worker that became ready has state to drain: stop it as a quit does, not as an unwind.
      await stopOwnedLocalWorker().catch(() => undefined)
      return stoppedWorkerStatus()
    }
    return { status: 'running', connection: info }
  } catch (firstError) {
    if (localWorkerShutdownRequested) {
      await stopOwnedLocalWorker({ mode: 'abort' }).catch(() => undefined)
      return stoppedWorkerStatus()
    }
    const recoveredConnection = await recoverAfterFailedWorkerStart(userDataPath)
    if (localWorkerShutdownRequested) {
      await stopOwnedLocalWorker({ mode: 'abort' }).catch(() => undefined)
      return stoppedWorkerStatus()
    }
    if (recoveredConnection) {
      const recovered = otherRunningWorker(recoveredConnection)
      writeStartAttemptLine({ kind: 'raced', pid: recoveredConnection.pid })
      return recovered
    }

    writeStartAttemptLine({ kind: 'retrying' })
    try {
      const retryInfo = await runStartAttempt(2, args, userDataPath)
      if (localWorkerShutdownRequested) {
        // Ready: drain it (see above).
        await stopOwnedLocalWorker().catch(() => undefined)
        return stoppedWorkerStatus()
      }
      return { status: 'running', connection: retryInfo }
    } catch (retryError) {
      await stopOwnedLocalWorker({ mode: 'abort' }).catch(() => undefined)
      if (localWorkerShutdownRequested) {
        return stoppedWorkerStatus()
      }
      throw retryError instanceof Error ? retryError : firstError
    }
  }
}

export function startLocalWorker(): Promise<WorkerStatusResult> {
  if (localWorkerShutdownRequested) {
    return Promise.resolve(stoppedWorkerStatus())
  }
  if (startLocalWorkerPromise) {
    return startLocalWorkerPromise
  }

  const operation = startLocalWorkerInternal()
  startLocalWorkerPromise = operation

  void operation
    .finally(() => {
      if (startLocalWorkerPromise === operation) {
        startLocalWorkerPromise = null
      }
    })
    .catch(() => undefined)

  return operation
}

export async function stopLocalWorker(): Promise<WorkerStatusResult> {
  if ((await stopOwnedLocalWorker()) || !(await resolveConnectionFromUserData())) {
    return stoppedWorkerStatus()
  }

  throw createAppError('worker.stop_not_owned')
}

export async function getLocalWorkerWebUiUrl(): Promise<string | null> {
  return await resolveLocalWorkerWebUiUrl(async () => {
    const connection = await resolveConnectionFromUserData()
    if (connection) {
      assertSupportedWorkerVersion(null, connection.appVersion)
    }
    return connection
  })
}
