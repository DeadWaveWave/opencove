import { LOCAL_WORKER_READY_TIMEOUT_MS } from './localWorkerReadyTimeout'

export type LocalWorkerStartFailureKind = 'timeout' | 'exited' | 'unreachable'

/**
 * A failed local Worker start attempt. The kind (not the message) is what the diagnostics read,
 * so a reason cannot be dropped by rewording an error. Messages stay as they were before the
 * diagnostics existed: other code and tests match them.
 */
export class LocalWorkerStartError extends Error {
  readonly kind: LocalWorkerStartFailureKind
  readonly spawnToReadyMs: number | null
  readonly healthMs: number | null
  readonly exitCode: number | null

  constructor(
    kind: LocalWorkerStartFailureKind,
    message: string,
    details: {
      spawnToReadyMs?: number | null
      healthMs?: number | null
      exitCode?: number | null
    } = {},
  ) {
    super(message)
    this.name = 'LocalWorkerStartError'
    this.kind = kind
    this.spawnToReadyMs = details.spawnToReadyMs ?? null
    this.healthMs = details.healthMs ?? null
    this.exitCode = details.exitCode ?? null
  }
}

export function describeStartFailure(error: unknown): string {
  if (error instanceof LocalWorkerStartError) {
    switch (error.kind) {
      case 'timeout':
        return `timeout (no ready line within ${LOCAL_WORKER_READY_TIMEOUT_MS} ms)`
      case 'exited':
        return `exited before ready (code=${error.exitCode ?? 1})`
      case 'unreachable':
        return `endpoint unreachable (health check ${error.healthMs ?? 0} ms)`
    }
  }
  return error instanceof Error ? error.message : String(error)
}

export type StartAttemptLine =
  | { kind: 'ready'; attempt: number; spawnToReadyMs: number; healthMs: number }
  | { kind: 'failed'; attempt: number; error: unknown; elapsedSinceSpawnMs: number }
  | { kind: 'retrying' }
  | { kind: 'raced'; pid: number }

/** The one stderr line per start-attempt event. E2E process diagnostics capture these. */
export function formatStartAttemptLine(line: StartAttemptLine): string {
  switch (line.kind) {
    case 'ready':
      return `[opencove] local worker start attempt ${line.attempt} ready: spawn-to-ready ${line.spawnToReadyMs} ms, health ${line.healthMs} ms\n`
    case 'failed': {
      const elapsedMs =
        line.error instanceof LocalWorkerStartError && line.error.spawnToReadyMs !== null
          ? line.error.spawnToReadyMs
          : line.elapsedSinceSpawnMs
      return `[opencove] local worker start attempt ${line.attempt} failed after ${elapsedMs} ms: ${describeStartFailure(line.error)}\n`
    }
    case 'retrying':
      return '[opencove] local worker start: retrying once\n'
    case 'raced':
      return `[opencove] local worker start: using the Worker that appeared during recovery (pid ${line.pid})\n`
  }
}
