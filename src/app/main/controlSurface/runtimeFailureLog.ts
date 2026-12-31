import { join } from 'node:path'
import { appendBoundedRuntimeDiagnosticsLine } from '../../../platform/persistence/runtimeDiagnosticsFile'
import { writeDiagnosticLine } from './diagnosticLine'

export type RuntimeFailure = {
  /** How the line on stderr begins. */
  label: string
  /** The name in the log file; an issue report keeps samples of every name. */
  event: string
  /** Never the message of an error, a command, a path or the payload. */
  fields: Record<string, unknown>
}

export type RuntimeFailureLog = (failure: RuntimeFailure) => void

/** The same failure goes to the log file once in this time; the next line counts the ones left out. */
const REPEAT_WINDOW_MS = 60_000

/**
 * Records a failure of this Worker on stderr, and, given its data folder, in the log file that an
 * issue report carries.
 */
export function createRuntimeFailureLog(userDataPath?: string): RuntimeFailureLog {
  const written = new Map<string, { at: number; suppressedCount: number }>()
  return ({ label, event, fields }) => {
    writeDiagnosticLine(label, fields)
    if (userDataPath === undefined) {
      return
    }
    const signature = JSON.stringify([event, fields])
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
          event,
          details: { ...fields, suppressedCount: previous?.suppressedCount ?? 0 },
        }),
      )
    } catch {
      // A log that cannot be written must not replace the answer to the caller.
    }
  }
}
