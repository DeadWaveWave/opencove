import { systemErrorFields } from '../../../../shared/errors/systemErrorFields'

export type TerminalSpawnFailureStage = 'prepare' | 'spawn'

const PTY_HOST_PREFIX = '[pty-host] '

/**
 * The PTY host's own fixed reason, such as "spawn timeout after 5000ms" or "exited with code 1",
 * cut before the first colon: what follows a colon can name a command or a path.
 */
function ptyHostReason(error: unknown): string | undefined {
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
    name: error instanceof Error ? error.name : typeof error,
    ...systemErrorFields(error),
    ...(host ? { ptyHost: host } : {}),
  }
}

/**
 * Where a spawn error becomes `terminal.spawn_failed`, write why to stderr, which the main
 * process (and the Worker, whose stderr main forwards) keeps in its log (#947).
 */
export function logTerminalSpawnFailure(stage: TerminalSpawnFailureStage, error: unknown): void {
  try {
    process.stderr.write(
      `[opencove] terminal.spawn_failed ${JSON.stringify(terminalSpawnFailureEvidence(stage, error))}\n`,
    )
  } catch {
    // A closed stderr must not replace the spawn error.
  }
}
