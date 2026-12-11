import { AsyncLocalStorage } from 'node:async_hooks'
import type { ResidentContext } from '../../../shared/runtime/agentHook/residentContext'

/** Session authority is independent of an optional canvas-node binding. */
export interface CanvasSpawnIdentity {
  readonly delegated?: boolean
  readonly projectId: string
  readonly spaceId: string
  readonly nodeId: string | null
}

export const canvasSpawnIdentity = new AsyncLocalStorage<CanvasSpawnIdentity>()
export const canvasSpawnOperations = new Set([
  'pty.spawn',
  'pty.spawnInMount',
  'session.spawnTerminal',
  'session.launchAgent',
  'session.launchAgentInMount',
])

/** IDs only: the resident primer never receives titles or other user-controlled text. */
export function localCanvasResidentContext(): ResidentContext {
  const identity = canvasSpawnIdentity.getStore()
  return identity?.nodeId && !identity.delegated
    ? { nodeId: identity.nodeId, spaceId: identity.spaceId, projectId: identity.projectId }
    : 'none'
}
