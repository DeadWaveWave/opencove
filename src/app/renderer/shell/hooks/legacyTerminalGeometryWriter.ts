// @compat-file terminal-geometry-renderer-writer
import { applyRuntimeObservation } from '@contexts/workspace/presentation/renderer'
import type { TerminalGeometryEvent } from '@shared/contracts/dto'
import { updateWorkspacesWithTerminalGeometry } from './updateWorkspacesWithTerminalGeometry'

/**
 * Invariant I1 (#913): the Worker that commits a session's geometry is the only writer of
 * `terminalGeometry` in the shared document. A renderer writes the field only as the launch input of
 * a session it starts (create, launch, relaunch, resume, the prepare/publish projection and
 * hydration's prepared value), never from an observation. Desktop can still reuse an older Worker that does not
 * record it, and only for that Worker may the renderer write it, as before. This module is the
 * renderer's single write path for the observed field, and a write needs a permit that only the
 * capability gate below can mint, so while a Worker advertises `features.terminalGeometryObservationV1`
 * the renderer has no way to write an observation (it neither changes the store nor asks for a save).
 */
declare const permitBrand: unique symbol
export type LegacyGeometryWritePermit = { readonly [permitBrand]: true }

const mintedPermits = new WeakSet<object>()

function mintPermit(): LegacyGeometryWritePermit &
  (PermitIsNominal extends true ? unknown : never) {
  const permit = {} as LegacyGeometryWritePermit
  mintedPermits.add(permit)
  return permit
}

// Compile-time proof (checked by `pnpm check`) that the brand has teeth: a plain geometry event
// must not be assignable to a permit.
type MustHold<T extends true> = T
type PermitIsNominal = MustHold<
  TerminalGeometryEvent extends LegacyGeometryWritePermit ? false : true
>
type ApplyObservation = (observe: Parameters<typeof applyRuntimeObservation>[0]) => unknown
type GeometryEvent = Pick<TerminalGeometryEvent, 'sessionId' | 'cols' | 'rows'>

/** The only function that writes the live `terminalGeometry` field in the renderer. */
export function writeLegacyTerminalGeometry(
  permit: LegacyGeometryWritePermit,
  event: GeometryEvent,
  apply: ApplyObservation = applyRuntimeObservation,
): void {
  if (!mintedPermits.has(permit)) {
    throw new Error('Terminal geometry is written by the Worker that committed it.')
  }
  apply(workspaces => {
    const result = updateWorkspacesWithTerminalGeometry({
      workspaces,
      sessionId: event.sessionId,
      cols: event.cols,
      rows: event.rows,
    })
    return { ...result, durableDidChange: result.didChange }
  })
}

function advertisesGeometryObservation(capabilities: unknown): boolean {
  const features = (
    capabilities as { features?: { terminalGeometryObservationV1?: unknown } } | undefined
  )?.features
  return features?.terminalGeometryObservationV1 === true
}

/**
 * Asks the connected Worker once, then writes a geometry only when it does not record geometry
 * itself. Without a Control Surface there is no Worker to advertise anything, so the write is
 * immediate. A failed query is not cached and falls back to the write, which is harmless beside a
 * Worker that records the same value (both are CAS-serialized and agree).
 *
 * Accepted limits, as in `legacyAgentExitWriter`: the answer is cached for the hook's lifetime, so
 * a reconnect to a Worker of another version is not noticed until reload; a failed query fails
 * open (writes); and a query that never settles holds geometry events until it does.
 */
export function createLegacyTerminalGeometryWriter(options: {
  readCapabilities?: () => Promise<unknown>
  apply?: ApplyObservation
}): { onGeometry: (event: GeometryEvent) => void | Promise<void> } {
  let workerRecords: boolean | null = options.readCapabilities ? null : false
  let query: Promise<boolean> | null = null

  const resolveWorkerRecords = async (): Promise<boolean> => {
    if (workerRecords !== null) {
      return workerRecords
    }
    query ??= options.readCapabilities!().then(
      capabilities => {
        workerRecords = advertisesGeometryObservation(capabilities)
        return workerRecords
      },
      () => {
        query = null
        return false
      },
    )
    return await query
  }

  return {
    onGeometry: event => {
      if (workerRecords === true) {
        return
      }
      if (workerRecords === false) {
        writeLegacyTerminalGeometry(mintPermit(), event, options.apply)
        return
      }
      return resolveWorkerRecords().then(records => {
        if (!records) {
          writeLegacyTerminalGeometry(mintPermit(), event, options.apply)
        }
      })
    },
  }
}
