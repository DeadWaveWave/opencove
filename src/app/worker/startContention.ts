import type { ControlSurfaceConnectionInfo } from '../main/controlSurface/controlSurfaceHttpServer.contract'
import type { acquireWorkerSingleInstanceLock } from './singleInstanceLock'

type AcquireResult = Awaited<ReturnType<typeof acquireWorkerSingleInstanceLock>>
type AcquiredLock = Extract<AcquireResult, { status: 'acquired' }>

/** What the Worker that holds the owner lock has published so far. */
export type WinnerState =
  /** No connection file yet: the winner is still starting. */
  | 'unpublished'
  /** A connection is published but does not answer yet (or any more). */
  | 'unreachable'
  /** A connection is published that this launcher will never reuse; waiting cannot change that. */
  | 'incompatible'
  | { reuse: ControlSurfaceConnectionInfo }

export type StartContentionOutcome =
  | { status: 'reuse'; info: ControlSurfaceConnectionInfo }
  | ({ status: 'acquired' } & AcquiredLock)
  | { status: 'refused' }

export interface StartContentionDeps {
  tryAcquire: () => Promise<AcquireResult>
  inspectWinner: () => Promise<WinnerState>
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** How long a winner that is still starting is waited for; 0 refuses at once. */
  waitMs?: number
}

/** About how long a starting winner needs to publish; tmux and the VS Code CLI wait the same way. */
export const START_CONTENTION_WAIT_MS = 3_000
const START_CONTENTION_POLL_MS = 100

/** Only the CLI waits; Desktop and managed launchers refuse at once (Desktop has its own lease wait). */
export function startContentionWaitMs(startedBy: 'cli' | 'desktop' | 'managed'): number {
  return startedBy === 'cli' ? START_CONTENTION_WAIT_MS : 0
}

/**
 * A Worker that finds the owner lock held is racing a winner that may still be starting. It waits a
 * bounded time for the winner's connection (reuse) or for the lock to free (start), and refuses
 * only when neither happens in time or the winner can never be reused.
 */
export async function settleStartContention(
  deps: StartContentionDeps,
): Promise<StartContentionOutcome> {
  const deadline = deps.now() + (deps.waitMs ?? START_CONTENTION_WAIT_MS)
  for (;;) {
    const lock = await deps.tryAcquire()
    if (lock.status === 'acquired') {
      return { ...lock, status: 'acquired' }
    }
    const winner = await deps.inspectWinner()
    if (typeof winner === 'object') {
      return { status: 'reuse', info: winner.reuse }
    }
    if (winner === 'incompatible' || deps.now() >= deadline) {
      return { status: 'refused' }
    }
    await deps.sleep(START_CONTENTION_POLL_MS)
  }
}
