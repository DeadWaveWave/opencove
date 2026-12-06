// @compat-file terminal-scrollback-renderer-writer
import type { PersistWriteResult } from './types'
import { scheduleNodeScrollbackWrite, scrollbackClearEpoch } from './scrollbackSchedule'

/**
 * Invariant I1 (#919): the Worker that holds a session-bound plain terminal checkpoints its
 * scrollback; no renderer uploads it. Desktop can still reuse an older Worker that reserves a
 * recovery record only when a renderer saves, and only for that Worker may a renderer upload, as
 * before. This module is the single path that uploads the scrollback of a session-bound node. A
 * write needs a permit that only the capability gate below can mint, so while a Worker advertises
 * `features.terminalScrollbackCheckpointV1` the renderer has no way to make that upload.
 */
declare const permitBrand: unique symbol
export type LegacyScrollbackWritePermit = { readonly [permitBrand]: true }

const mintedPermits = new WeakSet<object>()

function mintPermit(): LegacyScrollbackWritePermit &
  (PermitIsNominal extends true ? unknown : never) {
  const permit = {} as LegacyScrollbackWritePermit
  mintedPermits.add(permit)
  return permit
}

export type LegacyScrollbackWrite = {
  nodeId: string
  scrollback: string | null
  options?: { delayMs?: number; onResult?: (result: PersistWriteResult) => void }
}

// Compile-time proof (checked by `pnpm check`) that the brand has teeth: a plain write request must
// not be assignable to a permit.
type MustHold<T extends true> = T
type PermitIsNominal = MustHold<
  LegacyScrollbackWrite extends LegacyScrollbackWritePermit ? false : true
>

type ScheduleWrite = typeof scheduleNodeScrollbackWrite

/** The only function that uploads the scrollback of a session-bound node. */
export function writeLegacyTerminalScrollback(
  permit: LegacyScrollbackWritePermit,
  write: LegacyScrollbackWrite,
  schedule: ScheduleWrite = scheduleNodeScrollbackWrite,
): void {
  if (!mintedPermits.has(permit)) {
    throw new Error('Terminal scrollback is checkpointed by the Worker that holds the session.')
  }
  schedule(write.nodeId, write.scrollback, write.options)
}

function advertisesScrollbackCheckpoint(capabilities: unknown): boolean {
  const features = (
    capabilities as { features?: { terminalScrollbackCheckpointV1?: unknown } } | undefined
  )?.features
  return features?.terminalScrollbackCheckpointV1 === true
}

/**
 * Asks the connected Worker once, then uploads only when it does not checkpoint scrollback itself.
 * Without a Control Surface there is no Worker to advertise anything, so the upload is immediate.
 * A failed query is not cached and falls back to the upload. While the query is pending the
 * publish is held, never uploaded before the answer, and dropped if a clear for its node came first. Unlike geometry, a wrong "true" loses data, so
 * `reset` drops the answer when the Worker connection is lost or recovers.
 */
export function createLegacyTerminalScrollbackWriter(options: {
  readCapabilities?: () => Promise<unknown>
  schedule?: ScheduleWrite
  clearEpoch?: (nodeId: string) => number
}): { publish: (write: LegacyScrollbackWrite) => void | Promise<void>; reset: () => void } {
  const initial = options.readCapabilities ? null : false
  let workerCheckpoints: boolean | null = initial
  let query: Promise<boolean> | null = null
  let generation = 0
  const clearEpoch = options.clearEpoch ?? scrollbackClearEpoch

  const resolveWorkerCheckpoints = async (): Promise<boolean> => {
    if (workerCheckpoints !== null) {
      return workerCheckpoints
    }
    const asked = generation
    query ??= options.readCapabilities!().then(
      capabilities => {
        const answer = advertisesScrollbackCheckpoint(capabilities)
        if (asked === generation) {
          workerCheckpoints = answer
        }
        return answer
      },
      () => {
        query = null
        return false
      },
    )
    return await query
  }

  return {
    publish: write => {
      if (workerCheckpoints === true) {
        return
      }
      if (workerCheckpoints === false) {
        writeLegacyTerminalScrollback(mintPermit(), write, options.schedule)
        return
      }
      const epoch = clearEpoch(write.nodeId)
      return resolveWorkerCheckpoints().then(checkpoints => {
        // A clear scheduled while this publish was held is newer: writing now would undo it.
        if (!checkpoints && clearEpoch(write.nodeId) === epoch) {
          writeLegacyTerminalScrollback(mintPermit(), write, options.schedule)
        }
      })
    },
    reset: () => {
      generation += 1
      workerCheckpoints = initial
      query = null
    },
  }
}
