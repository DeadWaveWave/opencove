import type { RuntimeDiagnosticsDetailValue } from '@shared/contracts/dto'

/** Writes one line to `runtime-diagnostics.log`; a no-op where no desktop bridge is installed. */
export function logTerminalReplayDiagnostics(
  event: string,
  message: string,
  details: Record<string, RuntimeDiagnosticsDetailValue>,
): void {
  if (typeof window === 'undefined') {
    return
  }

  window.opencoveApi?.debug?.logRuntimeDiagnostics?.({
    source: 'renderer-workspace-canvas',
    level: 'info',
    event,
    message,
    details,
  })
}
