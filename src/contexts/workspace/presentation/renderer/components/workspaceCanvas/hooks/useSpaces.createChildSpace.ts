import { useCallback } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { Node } from '@xyflow/react'
import { createChildSpace } from '@contexts/space/application/createChildSpace'
import { resolveInnermostSpaceAtPoint } from '@contexts/space/application/spaceContainment'
import type { TerminalNodeData, WorkspaceSpaceState } from '../../../types'
import type { ShowWorkspaceCanvasMessage } from '../types'
import { expectDirectoryForNodes } from '../windowDirectory'
import { useCanvasUiCommands, useReadCanvasDocument } from '../../../store/canvasStoreContext'
import { useReadCanvasDirectories } from '../../../store/useProjectMountsStore'
import { useCanvasNodeWriter } from './useCanvasNodeWriter'

function resolveNodeCenter(node: Node<TerminalNodeData>): { x: number; y: number } {
  return {
    x: node.position.x + node.data.width / 2,
    y: node.position.y + node.data.height / 2,
  }
}

export function resolveSelectedChildSpaceParent(options: {
  spaces: WorkspaceSpaceState[]
  selectedNodes: Node<TerminalNodeData>[]
}): WorkspaceSpaceState | null {
  const parentIds = new Set<string>()
  let resolvedParent: WorkspaceSpaceState | null = null

  for (const node of options.selectedNodes) {
    const hit = resolveInnermostSpaceAtPoint(options.spaces, resolveNodeCenter(node))
    if (!hit) {
      return null
    }

    parentIds.add(hit.id)
    resolvedParent = hit
  }

  return parentIds.size === 1 ? resolvedParent : null
}

export function useWorkspaceCanvasCreateChildSpace({
  workspacePath,
  onShowMessage,
}: {
  workspacePath: string
  onShowMessage?: ShowWorkspaceCanvasMessage
}): {
  createChildSpaceInParent: (
    parentSpaceId: string,
    options?: { anchor?: { x: number; y: number } | null; nodeIds?: readonly string[] },
  ) => string | null
} {
  const ui = useCanvasUiCommands()
  const readDocument = useReadCanvasDocument()
  const readDirectories = useReadCanvasDirectories(workspacePath)
  const { updateCanvasDocument } = useCanvasNodeWriter()

  const { t } = useTranslation()

  const applyChildSpaceCreation = useCallback(
    (
      parentSpaceId: string,
      options?: { anchor?: { x: number; y: number } | null; nodeIds?: readonly string[] },
    ): string | null => {
      const nodeIds = options?.nodeIds ?? []
      // One read plans the whole change; the write below runs in the same call, so nothing can
      // land between them. The write's base is the store when it runs, which is this very document:
      // the Spaces the recipe returns are `document.spaces` planned forward, and the id returned
      // below names the Space they hold, so neither can differ from what the write commits. The node
      // frames come from the same document too, so they differ from the base's nodes only while a
      // gesture holds live positions on the shown workspace (Decision 5). A plan that crossed an
      // await would have to be made again from the recipe's own arguments.
      const document = readDocument()
      const result = createChildSpace({
        spaces: document.spaces,
        workspacePath,
        nodeFrames: document.nodes.map(node => ({
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: node.data.width,
          height: node.data.height,
        })),
        input: {
          parentSpaceId,
          initialNodeIds: [...nodeIds],
          anchor: options?.anchor ?? null,
        },
        createId: () => crypto.randomUUID(),
        defaultName: count => t('space.defaultChildName', { count }),
      })

      if (!result.ok) {
        onShowMessage?.(t('messages.childSpaceCreateFailed'), 'warning')
        return null
      }

      // The Spaces and the directories of the moved nodes are one store update.
      updateCanvasDocument(
        ({ nodes }) => ({
          nodes: expectDirectoryForNodes(nodes, {
            nodeIds: new Set(result.movedNodeIds),
            expectedDirectory: result.childSpace.directoryPath,
            fallbackExecutionDirectory: readDirectories().unrecorded,
          }),
          spaces: result.nextSpaces,
        }),
        { syncLayout: false, flush: true },
      )
      ui.closeContextMenu()
      ui.cancelSpaceRename()
      return result.childSpace.id
    },
    [onShowMessage, readDirectories, readDocument, t, ui, updateCanvasDocument, workspacePath],
  )

  return {
    createChildSpaceInParent: applyChildSpaceCreation,
  }
}
