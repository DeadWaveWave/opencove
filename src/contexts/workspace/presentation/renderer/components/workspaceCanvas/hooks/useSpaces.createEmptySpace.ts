import { useCallback } from 'react'
import { useSpaceCreationLifetime } from './useSpaces.creationLifetime'
import { useTranslation } from '@app/renderer/i18n'
import type { useWorkspaceCanvasCreateSpace } from './useSpaces.createSpace'
import type { WorkspaceSpaceRect, WorkspaceSpaceState } from '../../../types'
import { sanitizeSpaces } from '../helpers'
import {
  createTopLevelSpaceRecord,
  emptySpaceSize,
} from '@contexts/workspace/domain/workspaceBootstrap'
import { resolveNodesPlacement } from './useNodesStore.resolvePlacement'
import { resolveSpaceMountLaunchContext } from './spaceMountLaunchContext'
import {
  useCanvasDocumentCommands,
  useCanvasUiCommands,
  useReadCanvasDocument,
} from '../../../store/canvasStoreContext'

type Options = Pick<
  Parameters<typeof useWorkspaceCanvasCreateSpace>[0],
  'workspaceId' | 'workspacePath' | 'standardWindowSizeBucket' | 'onShowMessage'
> & { resolveDefaultSpaceName: () => string }

export function useCreateEmptySpace({
  workspaceId,
  workspacePath,
  standardWindowSizeBucket,
  onShowMessage,
  resolveDefaultSpaceName,
}: Options) {
  const ui = useCanvasUiCommands()
  const readDocument = useReadCanvasDocument()
  const documentCommands = useCanvasDocumentCommands()

  const { t } = useTranslation()
  // The mount lookup is async: when it returns after the canvas was left, nothing is created and
  // no message is shown for a workspace the user is no longer looking at.
  const shown = useSpaceCreationLifetime(workspaceId, workspacePath)

  return useCallback(
    async (point: { x: number; y: number }): Promise<string | null> => {
      let context: Awaited<ReturnType<typeof resolveSpaceMountLaunchContext>>
      try {
        context = await resolveSpaceMountLaunchContext({
          workspaceId,
          workspacePath,
          space: null,
          fallbackToFirstMount: true,
        })
      } catch (error) {
        if (shown()) {
          const message = error instanceof Error ? error.message : String(error)
          onShowMessage?.(t('messages.mountListFailed', { message }), 'error')
        }
        return null
      }
      if (!shown()) {
        return null
      }
      if (!context.mountId) {
        onShowMessage?.(t('messages.projectHasNoMounts'), 'warning')
        return null
      }
      const nextSpaceId = crypto.randomUUID()
      const normalizedName = resolveDefaultSpaceName()

      const size = emptySpaceSize(standardWindowSizeBucket)

      const desiredAnchor = {
        x: Math.round(point.x - size.width / 2),
        y: Math.round(point.y - size.height / 2),
      }

      const resolved = resolveNodesPlacement({
        anchor: desiredAnchor,
        size,
        getNodes: () => readDocument().nodes,
        getSpaceRects: () =>
          readDocument()
            .spaces.map(space => space.rect)
            .filter(
              (rect): rect is { x: number; y: number; width: number; height: number } =>
                rect !== null,
            ),
      })

      if (resolved.canPlace !== true) {
        onShowMessage?.(t('messages.noWindowSlotNearby'), 'warning')
        ui.closeContextMenu()
        ui.cancelSpaceRename()
        return null
      }

      const rect: WorkspaceSpaceRect = {
        x: Math.round(resolved.placement.x),
        y: Math.round(resolved.placement.y),
        width: size.width,
        height: size.height,
      }

      const nextSpace: WorkspaceSpaceState = createTopLevelSpaceRecord({
        id: nextSpaceId,
        name: normalizedName,
        directoryPath: context.workingDirectory,
        targetMountId: context.mountId,
        rect,
      })

      documentCommands.updateSpaces(spaces => sanitizeSpaces([...spaces, nextSpace]), {
        flush: true,
      })
      ui.closeContextMenu()
      ui.closeDialog('spaceTargetMountPicker')
      ui.cancelSpaceRename()
      return nextSpaceId
    },
    [
      documentCommands,
      shown,
      onShowMessage,
      readDocument,
      resolveDefaultSpaceName,
      ui,
      standardWindowSizeBucket,
      workspaceId,
      workspacePath,
      t,
    ],
  )
}
