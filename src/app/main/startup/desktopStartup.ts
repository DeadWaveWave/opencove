import type { StartupFailureChoice } from './startupFailureText'

/** Only `running` may open a window. `failed` is final: the process ends, by the user's answer or by a quit. */
type DesktopStartupPhase = 'starting' | 'running' | 'failed'

export interface DesktopStartupHost {
  isTest: boolean
  isQuitting(): boolean
  whenReady(): Promise<unknown>
  /** Calls the listener for errors nothing caught, until the returned function is called. */
  watchUncaughtErrors(listener: (error: unknown) => void): () => void
  /** One line in the log file; never the message of the error, which can hold user content. */
  logFailure(error: unknown): void
  /** One line too, but none that calls it a failure: the user quit before the start was over. */
  logEndedByQuit(error: unknown): void
  writeError(text: string): void
  /** Ends what an unfinished start left: windows, connections and the Worker this process owns. */
  abandonStart(): Promise<void>
  /** Shows the native dialog. When `signal` aborts, the dialog closes and the answer is not used. */
  askUser(error: unknown, signal: AbortSignal): Promise<StartupFailureChoice>
  openLogFolder(): void
  /** Starts the app again as soon as this process, and with it the single-instance lock, is gone. */
  relaunchAfterExit(): void
  exit(code: number): void
}

export interface DesktopStartup {
  phase(): DesktopStartupPhase
  run(start: () => Promise<void>): Promise<void>
  /** After a failed start, brings the dialog in front of the user again. */
  showFailureAgain(): void
}

function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

/**
 * The one end of every failure between the first statement of the app and its first window. Without
 * it the process would stay alive with no window and keep the single-instance lock.
 */
export function createDesktopStartup(host: DesktopStartupHost): DesktopStartup {
  let phase: DesktopStartupPhase = 'starting'
  let openDialog: AbortController | null = null

  const askUntilAnswered = async (error: unknown): Promise<'retry' | 'quit'> => {
    const dialog = new AbortController()
    openDialog = dialog
    const answer = await host.askUser(error, dialog.signal)
    if (dialog.signal.aborted) {
      return await askUntilAnswered(error)
    }
    if (answer === 'openLogFolder') {
      host.openLogFolder()
      return await askUntilAnswered(error)
    }
    return answer
  }

  const fail = async (error: unknown): Promise<void> => {
    const isFirst = phase !== 'failed'
    phase = 'failed'
    // A quit stops the Worker the start waits for, and then ends the process by itself.
    if (host.isQuitting()) {
      host.logEndedByQuit(error)
      return
    }
    host.logFailure(error)
    host.writeError(`OpenCove could not start: ${describeError(error)}`)
    // The first failure has the dialog.
    if (!isFirst) {
      return
    }

    const abandoned = host.abandonStart().catch(abandonError => {
      host.writeError(`the failed start was not cleaned up: ${describeError(abandonError)}`)
    })
    if (host.isTest) {
      await abandoned
      host.exit(1)
      return
    }

    const answer = await host
      .whenReady()
      .then(() => askUntilAnswered(error))
      .catch(dialogError => {
        host.writeError(`the startup dialog failed: ${describeError(dialogError)}`)
        return 'quit' as const
      })
    // A Worker that is still running would meet the restarted app as one it does not own.
    await abandoned
    if (answer === 'retry') {
      host.relaunchAfterExit()
    }
    host.exit(answer === 'retry' ? 0 : 1)
  }

  const stopWatching = host.watchUncaughtErrors(error => void fail(error))

  return {
    phase: () => phase,
    run: async start => {
      stopWatching()
      if (phase === 'failed') {
        return
      }
      try {
        await start()
        phase = 'running'
      } catch (error) {
        await fail(error)
      }
    },
    showFailureAgain: () => openDialog?.abort(),
  }
}
