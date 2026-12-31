const ignore = (): void => undefined

/**
 * Keep this process running when nobody reads its output any more: the line is lost, not the
 * process. Node reports a failed write to stdout or stderr as an 'error' event and never throws
 * it, so a try/catch around the write does not see it. Without a listener that event is an
 * uncaught exception: it ends a Worker with its terminals, or a PTY host in the middle of ending
 * its agents, and Electron's main process shows an error dialog.
 */
export function surviveLostOutputReader(): void {
  for (const stream of [process.stdout, process.stderr]) {
    if (stream.listenerCount('error') === 0) {
      stream.on('error', ignore)
    }
  }
}
