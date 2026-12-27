import type { ResidentContext } from '../../../../shared/runtime/agentHook/residentContext'
import { terminalEnvironment } from '../../../../shared/runtime/terminalEnvironment.mjs'
import {
  emitTerminalAgentDiagnostic,
  terminalAgentFailureReason,
  type TerminalAgentDiagnostic,
  type TerminalAgentDiagnosticSink,
} from './TerminalAgentDiagnostics'
import { posix, win32, type PlatformPath } from 'node:path'
import type { TerminalRuntimeKind } from '../../../../shared/contracts/dto'
import type { TerminalAgentActivityGateway } from './TerminalAgentActivityGateway'
import type { TerminalAgentGatewayReservation } from './TerminalAgentActivityGateway'
import type {
  TerminalAgentTelemetryAssetStore,
  TerminalAgentTelemetryAssets,
} from './TerminalAgentTelemetryAssetStore'

export interface PrepareTerminalAgentActivityCommand {
  args: readonly string[]
  command: string
  cwd: string
  environment: Readonly<NodeJS.ProcessEnv> | undefined
  residentContext?: ResidentContext
  interactiveShell: boolean
  runtimeKind?: TerminalRuntimeKind
}

export interface PreparedTerminalAgentActivityEnvironment {
  args: readonly string[]
  command: string
  environment: NodeJS.ProcessEnv | undefined
  commit: (sessionId: string) => void
  dispose: () => Promise<void>
}

/** A shell whose rc wrappers keep the activity shim first on PATH: its activity is observed. */
export type ObservedTerminalShell = 'bash' | 'zsh'

export class TerminalAgentActivityEnvironmentService {
  private readonly inheritedPath: string
  private readonly path: PlatformPath
  /** Sessions whose activity this Worker observes, by session id, until their artifacts go. */
  private readonly observed = new Map<string, ObservedTerminalShell>()

  public constructor(
    private readonly options: {
      assets: Pick<TerminalAgentTelemetryAssetStore, 'ensure'>
      gateway: Pick<TerminalAgentActivityGateway, 'reserveTerminal' | 'hasLiveInvocation'>
      diagnostic?: TerminalAgentDiagnosticSink
      inheritedPath: string
      inheritedShell: string
      platform: NodeJS.Platform
    },
  ) {
    this.inheritedPath = options.inheritedPath
    this.path = options.platform === 'win32' ? win32 : posix
  }

  public async prepare(
    command: PrepareTerminalAgentActivityCommand,
  ): Promise<PreparedTerminalAgentActivityEnvironment> {
    if (this.isWslSpawn(command)) {
      return unchanged(command)
    }
    let stage: Extract<TerminalAgentDiagnostic, { type: 'prepare-fallback' }>['stage'] = 'assets'
    let reservation: TerminalAgentGatewayReservation | null = null
    try {
      const assets = await this.options.assets.ensure()
      stage = 'reservation'
      reservation = await this.options.gateway.reserveTerminal({
        residentContext: command.residentContext,
      })
      stage = 'environment'
      return this.createPrepared(command, assets, reservation)
    } catch (error) {
      await reservation?.dispose().catch(() => undefined)
      emitTerminalAgentDiagnostic(this.options.diagnostic, {
        type: 'prepare-fallback',
        stage,
        reason: terminalAgentFailureReason(error),
      })
      return unchanged(command)
    }
  }

  /**
   * The shell whose activity this Worker observes in the session, or null when it cannot: a WSL
   * spawn, a failed preparation, a shell other than an interactive bash or zsh (its rc may put
   * another directory before the shim), or a session this Worker did not spawn. Only an observed
   * session's empty activity list means "no agent".
   */
  public observedShell(sessionId: string): ObservedTerminalShell | null {
    return this.observed.get(sessionId) ?? null
  }

  /** Whether an agent typed into the session is still running (see the invocation registry). */
  public hasLiveInvocation(sessionId: string): boolean {
    return this.options.gateway.hasLiveInvocation(sessionId)
  }

  private isWslSpawn(command: PrepareTerminalAgentActivityCommand): boolean {
    if (this.options.platform !== 'win32') {
      return false
    }
    const executable = this.path.basename(command.command).toLowerCase()
    return command.runtimeKind === 'wsl' || executable === 'wsl' || executable === 'wsl.exe'
  }

  private createPrepared(
    command: PrepareTerminalAgentActivityCommand,
    assets: TerminalAgentTelemetryAssets,
    reservation: TerminalAgentGatewayReservation,
  ): PreparedTerminalAgentActivityEnvironment {
    const environment = normalizeEnvironment(command.environment, this.options.platform)
    const currentPath = readPath(command.environment, this.options.platform) ?? this.inheritedPath
    environment.PATH = prependUniquePath(currentPath, assets.shimDirectory, this.path)
    environment[terminalEnvironment.terminalAgentEndpoint] = reservation.endpoint
    environment[terminalEnvironment.terminalAgentToken] = reservation.token
    // This is a new terminal scope, not a tool subprocess of the Agent that launched OpenCove.
    environment[terminalEnvironment.piStatusOwnerPid] = ''
    environment[terminalEnvironment.terminalAgentShimDirectory] = assets.shimDirectory

    const isSupportedShell =
      this.options.platform !== 'win32' &&
      command.interactiveShell &&
      isSupportedPosixInteractiveShell(command.command, this.path)
    if (isSupportedShell) {
      environment[terminalEnvironment.terminalAgentBashRc] = assets.bashRcPath
      environment[terminalEnvironment.terminalAgentOriginalZdotdir] = environment.ZDOTDIR ?? ''
      environment[terminalEnvironment.terminalAgentRealShell] =
        command.command || this.options.inheritedShell
      environment[terminalEnvironment.terminalAgentZshDotDirectory] = assets.zshDotDirectory
    }

    const observedShell = isSupportedShell ? supportedShellName(command.command, this.path) : null
    let committed: string | null = null
    return {
      args: command.args,
      command: isSupportedShell ? assets.shellLauncherPath : command.command,
      environment,
      commit: sessionId => {
        reservation.commit(sessionId)
        if (observedShell && committed === null) {
          committed = sessionId
          this.observed.set(sessionId, observedShell)
        }
      },
      dispose: async () => {
        if (committed !== null) {
          this.observed.delete(committed)
        }
        await reservation.dispose()
      },
    }
  }
}

function unchanged(
  command: PrepareTerminalAgentActivityCommand,
): PreparedTerminalAgentActivityEnvironment {
  return {
    args: command.args,
    command: command.command,
    environment: command.environment ? { ...command.environment } : undefined,
    commit: () => undefined,
    dispose: async () => undefined,
  }
}

function supportedShellName(shell: string, path: PlatformPath): ObservedTerminalShell | null {
  const name = path.basename(shell).toLowerCase()
  return name === 'bash' || name === 'zsh' ? name : null
}

function isSupportedPosixInteractiveShell(shell: string, path: PlatformPath): boolean {
  return supportedShellName(shell, path) !== null
}

function prependUniquePath(currentPath: string, directory: string, path: PlatformPath): string {
  const normalizedDirectory = normalizePath(directory, path)
  const entries = currentPath
    .split(path.delimiter)
    .filter(entry => normalizePath(entry, path) !== normalizedDirectory)
  return [directory, ...entries].join(path.delimiter)
}

function normalizePath(value: string, path: PlatformPath): string {
  const resolved = path.resolve(value)
  return path === win32 ? resolved.toLowerCase() : resolved
}

function readPath(
  environment: Readonly<NodeJS.ProcessEnv> | undefined,
  platform: NodeJS.Platform,
): string | undefined {
  if (!environment) {
    return undefined
  }
  if (platform !== 'win32') {
    return environment.PATH
  }
  const key = Object.keys(environment).find(candidate => candidate.toLowerCase() === 'path')
  return key ? environment[key] : undefined
}

function normalizeEnvironment(
  environment: Readonly<NodeJS.ProcessEnv> | undefined,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const normalized = { ...environment }
  if (platform === 'win32') {
    for (const key of Object.keys(normalized)) {
      if (key.toLowerCase() === 'path') {
        delete normalized[key]
      }
    }
  }
  return normalized
}
