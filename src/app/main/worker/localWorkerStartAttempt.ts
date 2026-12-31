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
  private readonly readWorkerOutput: () => string

  constructor(
    kind: LocalWorkerStartFailureKind,
    message: string,
    details: {
      spawnToReadyMs?: number | null
      healthMs?: number | null
      exitCode?: number | null
      readWorkerOutput?: () => string
    } = {},
  ) {
    super(message)
    this.name = 'LocalWorkerStartError'
    this.kind = kind
    this.spawnToReadyMs = details.spawnToReadyMs ?? null
    this.healthMs = details.healthMs ?? null
    this.exitCode = details.exitCode ?? null
    this.readWorkerOutput = details.readWorkerOutput ?? (() => '')
  }

  /**
   * What the Worker said before it ended, or null. It can name files of the user: show it, but keep
   * it out of logs. Read late, because the exit of a process can arrive before its last output.
   */
  workerMessage(): string | null {
    return lastWorkerMessage(this.readWorkerOutput())
  }
}

const WORKER_LINE_PREFIX = '[opencove-worker] '

/** The Worker's own last line; without one (it crashed) the last line that names an error. */
export function lastWorkerMessage(output: string): string | null {
  const lines = output
    .split(/\r?\n/u)
    .map(line => line.trim())
    .filter(line => line.length > 0)
  const line =
    lines.findLast(candidate => candidate.startsWith(WORKER_LINE_PREFIX)) ??
    lines.findLast(candidate => /^(?:Uncaught )?\w*Error\b/u.test(candidate)) ??
    lines.at(-1)
  return line?.replace(WORKER_LINE_PREFIX, '') ?? null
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
