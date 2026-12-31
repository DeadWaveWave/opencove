import { killPreparedSession, mergeHydratedNodes } from '@contexts/workspace/presentation/renderer'
import { useAppStore, type AppStoreState } from '../store/useAppStore'

type RuntimeNode = AppStoreState['workspaces'][number]['nodes'][number]

/**
 * Gives its window what the Worker prepared for it. While the Worker prepared it, the window may
 * have been closed or have started another session. It did not hold this session yet, so nothing
 * else ends it: a session that no window takes is ended here.
 */
export async function placePreparedNode({
  workspaceId,
  prepared,
  canTake,
  merge,
}: {
  workspaceId: string
  prepared: RuntimeNode
  canTake: (current: RuntimeNode) => boolean
  merge: (current: RuntimeNode, prepared: RuntimeNode) => RuntimeNode
}): Promise<void> {
  let taken = false
  mergeHydratedNodes(workspaceId, nodes =>
    nodes.map(node => {
      if (node.id !== prepared.id || !canTake(node)) {
        return node
      }
      taken = true
      return merge(node, prepared)
    }),
  )
  const sessionId = prepared.data.sessionId.trim()
  if (taken || sessionId.length === 0) {
    return
  }
  const holder = useAppStore
    .getState()
    .workspaces.find(workspace => workspace.id === workspaceId)
    ?.nodes.find(node => node.id === prepared.id)
  // A session that ran before belongs to the window as long as there is one.
  const isHeld =
    holder !== undefined &&
    (prepared.data.isLiveSessionReattach === true || holder.data.sessionId.trim() === sessionId)
  if (!isHeld) {
    await killPreparedSession(sessionId).catch(() => undefined)
  }
}
