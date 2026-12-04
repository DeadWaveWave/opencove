import type { applyRuntimeObservation } from '@contexts/workspace/presentation/renderer'
import { isLiveSessionId, nodeKindHostsPtySession } from '@shared/contracts/nodeKindDescriptors'

type Workspaces = Parameters<Parameters<typeof applyRuntimeObservation>[0]>[0]
type Workspace = Workspaces[number]

/**
 * Sets the geometry of every node bound to `sessionId`, in any workspace, when it differs. Only a
 * kind that owns a PTY session is touched, and a blank session id names nothing.
 */
export function updateWorkspacesWithTerminalGeometry({
  workspaces,
  sessionId,
  cols,
  rows,
}: {
  workspaces: Workspaces
  sessionId: string
  cols: number
  rows: number
}): { nextWorkspaces: Workspace[]; didChange: boolean } {
  let didChange = false
  if (!isLiveSessionId(sessionId)) {
    return { nextWorkspaces: [...workspaces], didChange }
  }

  const nextWorkspaces = workspaces.map(workspace => {
    let workspaceDidChange = false

    const nextNodes = workspace.nodes.map(node => {
      if (
        node.data.sessionId !== sessionId ||
        !nodeKindHostsPtySession(node.data.kind) ||
        (node.data.terminalGeometry?.cols === cols && node.data.terminalGeometry.rows === rows)
      ) {
        return node
      }

      workspaceDidChange = true
      return { ...node, data: { ...node.data, terminalGeometry: { cols, rows } } }
    })

    if (!workspaceDidChange) {
      return workspace
    }

    didChange = true
    return { ...workspace, nodes: nextNodes }
  })

  return { nextWorkspaces, didChange }
}
