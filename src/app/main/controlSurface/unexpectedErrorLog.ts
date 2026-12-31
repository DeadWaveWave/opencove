import { join } from 'node:path'
import { appendBoundedRuntimeDiagnosticsLine } from '../../../platform/persistence/runtimeDiagnosticsFile'
import { errorEvidence } from '../../../shared/errors/systemErrorFields'
import { writeDiagnosticLine } from './diagnosticLine'

/** A failure no handler expected: `code` is what the caller gets in place of the error. */
export type UnexpectedOperationError = { operation: string; code: string; error: unknown }

/** The same failure goes to the log file once in this time; the next line counts the ones left out. */
const REPEAT_WINDOW_MS = 60_000

/**
 * Records each unexpected failure on stderr, and, given the data folder of the Worker, in the log
 * file that an issue report carries. Both hold the type of the error and its system call, never its
 * message or the payload (see `errorEvidence`).
 */
export function createUnexpectedErrorLog(
  userDataPath?: string,
): (failure: UnexpectedOperationError) => void {
  const written = new Map<string, { at: number; suppressedCount: number }>()
  return ({ operation, code, error }) => {
    const fields = { operation, code, error: errorEvidence(error) }
    writeDiagnosticLine('unexpected operation error', fields)
    if (userDataPath === undefined) {
      return
    }
    const signature = JSON.stringify(fields)
    const now = Date.now()
    const previous = written.get(signature)
    if (previous && now - previous.at < REPEAT_WINDOW_MS) {
      previous.suppressedCount += 1
      return
    }
    written.set(signature, { at: now, suppressedCount: 0 })
    try {
      appendBoundedRuntimeDiagnosticsLine(
        join(userDataPath, 'logs', 'runtime-diagnostics.log'),
        JSON.stringify({
          ts: new Date(now).toISOString(),
          source: 'control-surface',
          level: 'error',
          event: 'unexpected-operation-error',
          details: { ...fields, suppressedCount: previous?.suppressedCount ?? 0 },
        }),
      )
    } catch {
      // A log that cannot be written must not replace the answer to the caller.
    }
  }
}
