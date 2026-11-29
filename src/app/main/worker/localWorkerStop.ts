export type WorkerStopMode = 'graceful' | 'abort'
export type WorkerStopMethod = 'ipc-request' | 'signal' | 'terminate'

/**
 * How Desktop asks the Worker it started to stop.
 *
 * - macOS and Linux: SIGTERM, which the Worker turns into its drain (unchanged).
 * - Windows: `kill()` is `TerminateProcess`, which skips the drain and the terminal checkpoint
 *   flush. A Worker that is ready and whose IPC channel is open gets the cooperative request the CLI
 *   already uses for its own child. A Worker that never became ready has nothing to drain, and a
 *   closed channel cannot carry the request, so both end at once, as does an `abort`, which is
 *   a start attempt being unwound rather than a quit.
 */
export function resolveWorkerStopMethod(input: {
  platform: NodeJS.Platform
  mode: WorkerStopMode
  ready: boolean
  ipcConnected: boolean
}): WorkerStopMethod {
  if (input.platform !== 'win32') {
    return 'signal'
  }
  if (input.mode === 'abort' || !input.ready || !input.ipcConnected) {
    return 'terminate'
  }
  return 'ipc-request'
}
