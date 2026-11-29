// @compat-file agent-exit-renderer-writer
import { planAgentSessionExit } from '@contexts/agent/domain'
import { applyRuntimeObservation } from '@contexts/workspace/presentation/renderer'

/**
 * Invariant I1: the Worker that observed a PTY exit is the only writer of an agent's exit fields.
 * Desktop can still reuse an older Worker that does not record them, and only for that Worker may
 * the renderer write them, as before. This module is the renderer's single write path for exit
 * fields, and a write needs a permit that only the capability gate below can mint. The permit
 * exists for a Worker that does not advertise `features.agentExitObservationV1`, so while one
 * does, the renderer has no way to write them.
 */
declare const permitBrand: unique symbol
export type LegacyExitWritePermit = { readonly [permitBrand]: true }

const mintedPermits = new WeakSet<object>()

function mintPermit(): LegacyExitWritePermit & (PermitIsNominal extends true ? unknown : never) {
  const permit = {} as LegacyExitWritePermit
  mintedPermits.add(permit)
  return permit
}

export type AgentExitEvent = { sessionId: string; exitCode: number }

// Compile-time proof (checked by `pnpm check`) that the brand has teeth: a plain exit event must not
// be assignable to a permit. If the brand is weakened to `object`, `{}` or `any`, this stops compiling.
type MustHold<T extends true> = T
type PermitIsNominal = MustHold<AgentExitEvent extends LegacyExitWritePermit ? false : true>
type Workspaces = Parameters<Parameters<typeof applyRuntimeObservation>[0]>[0]
type ApplyObservation = (observe: Parameters<typeof applyRuntimeObservation>[0]) => unknown

export function updateWorkspacesWithAgentExit({
  workspaces,
  sessionId,
  exitCode,
  now,
}: {
  workspaces: Workspaces
  sessionId: string
  exitCode: number
  now: string
}): { nextWorkspaces: Workspaces[number][]; didChange: boolean } {
  let didChange = false

  const nextWorkspaces = workspaces.map(workspace => {
    let workspaceDidChange = false

    const nextNodes = workspace.nodes.map(node => {
      const plan = planAgentSessionExit(
        { kind: node.data.kind, sessionId: node.data.sessionId, status: node.data.status },
        { sessionId, exitCode, endedAt: now },
      )
      if (!plan) {
        return node
      }

      workspaceDidChange = true
      return { ...node, data: { ...node.data, ...plan } }
    })

    if (!workspaceDidChange) {
      return workspace
    }

    didChange = true
    return { ...workspace, nodes: nextNodes }
  })

  return { nextWorkspaces, didChange }
}

/** The only function that writes exit fields in the renderer. */
export function writeLegacyAgentExit(
  permit: LegacyExitWritePermit,
  event: AgentExitEvent,
  apply: ApplyObservation = applyRuntimeObservation,
): void {
  if (!mintedPermits.has(permit)) {
    throw new Error('Agent exit fields are written by the Worker that observed the exit.')
  }
  const now = new Date().toISOString()
  apply(workspaces => {
    const result = updateWorkspacesWithAgentExit({
      workspaces,
      sessionId: event.sessionId,
      exitCode: event.exitCode,
      now,
    })
    return { ...result, durableDidChange: result.didChange }
  })
}

function advertisesAgentExitObservation(capabilities: unknown): boolean {
  const features = (capabilities as { features?: { agentExitObservationV1?: unknown } } | undefined)
    ?.features
  return features?.agentExitObservationV1 === true
}

/**
 * Asks the connected Worker once, then writes an exit only when it does not record exits itself.
 * Without a Control Surface there is no Worker to advertise anything, so the write is immediate. A
 * failed query is not cached and falls back to the write, which is harmless beside a Worker that
 * records the same exit (both are CAS-serialized and agree on status and code).
 */
export function createLegacyAgentExitWriter(options: {
  readCapabilities?: () => Promise<unknown>
  apply?: ApplyObservation
}): { onExit: (event: AgentExitEvent) => void | Promise<void> } {
  let workerRecords: boolean | null = options.readCapabilities ? null : false
  let query: Promise<boolean> | null = null

  const resolveWorkerRecords = async (): Promise<boolean> => {
    if (workerRecords !== null) {
      return workerRecords
    }
    query ??= options.readCapabilities!().then(
      capabilities => {
        workerRecords = advertisesAgentExitObservation(capabilities)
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
    onExit: event => {
      if (workerRecords === true) {
        return
      }
      if (workerRecords === false) {
        writeLegacyAgentExit(mintPermit(), event, options.apply)
        return
      }
      return resolveWorkerRecords().then(records => {
        if (!records) {
          writeLegacyAgentExit(mintPermit(), event, options.apply)
        }
      })
    },
  }
}
