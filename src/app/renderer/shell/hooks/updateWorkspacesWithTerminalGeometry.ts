import type { applyRuntimeObservation } from '@contexts/workspace/presentation/renderer'

type Workspaces = Parameters<Parameters<typeof applyRuntimeObservation>[0]>[0]
type Workspace = Workspaces[number]

/**
 * Sets the geometry of every node bound to `sessionId` (only terminals and agents carry a session),
 * in any workspace, when it differs. Drops nothing else.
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

  const nextWorkspaces = workspaces.map(workspace => {
    let workspaceDidChange = false

    const nextNodes = workspace.nodes.map(node => {
      if (
        node.data.sessionId !== sessionId ||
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
