import { errorEvidence, systemErrorFields } from '../../../../shared/errors/systemErrorFields'
import { createRuntimeFailureLog, type RuntimeFailureLog } from '../runtimeFailureLog'

export type TerminalSpawnFailureStage = 'prepare' | 'spawn'

const PTY_HOST_PREFIX = '[pty-host] '

/**
 * A spawn error whose message, argv and environment stay private: it carries on only what the log may
 * say about it.
 */
export class PrivateSpawnError extends Error {
  public override readonly name = 'Error'

  public readonly ptyHost: string | undefined

  public constructor(message: string, error: unknown) {
    super(message)
    this.ptyHost = ptyHostReason(error)
    Object.assign(this, systemErrorFields(error))
  }
}

/**
 * The PTY host's own fixed reason, such as "spawn timeout after 5000ms" or "exited with code 1",
 * cut before the first colon: what follows a colon can name a command or a path.
 */
function ptyHostReason(error: unknown): string | undefined {
  if (error instanceof PrivateSpawnError) {
    return error.ptyHost
  }
  const message = error instanceof Error ? error.message : undefined
  if (!message?.startsWith(PTY_HOST_PREFIX)) {
    return undefined
  }
  const reason = message.slice(PTY_HOST_PREFIX.length).split(':', 1)[0]?.trim()
  return reason ? reason.slice(0, 120) : undefined
}

/** The fields of the log line: never the message of a spawn error, its argv or its environment. */
export function terminalSpawnFailureEvidence(
  stage: TerminalSpawnFailureStage,
  error: unknown,
): Record<string, string | number> {
  const host = ptyHostReason(error)
  return {
    stage,
    ...errorEvidence(error),
    ...(host ? { ptyHost: host } : {}),
  }
}

/** Where a spawn error becomes `terminal.spawn_failed`, write why (#947). */
export function logTerminalSpawnFailure(
  stage: TerminalSpawnFailureStage,
  error: unknown,
  log: RuntimeFailureLog = createRuntimeFailureLog(),
): void {
  log({
    label: 'terminal.spawn_failed',
    event: 'terminal-spawn-failed',
    fields: terminalSpawnFailureEvidence(stage, error),
  })
}
