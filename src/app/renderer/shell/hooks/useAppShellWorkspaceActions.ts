import { useCallback } from 'react'
import type { TranslateFn } from '@app/renderer/i18n'
import { setWorkspaceActiveSpace } from '@contexts/workspace/presentation/renderer'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'
import type { ListMountsResult } from '@shared/contracts/dto'
import { readAgentsNeedingYou, useAgentAttentionStore } from '../store/useAgentAttentionStore'
import { useAppStore } from '../store/useAppStore'
import { toErrorMessage } from '../utils/format'
import { resolveNextAttention } from '../utils/nextAttention'
import { isAbsolutePath } from '../utils/pathHelpers'
import { removeWorkspace } from '../utils/removeWorkspace'

function resolveWorkspaceOpenInFileManagerPathFromFallback(
  workspace: WorkspaceState,
): string | null {
  const fallbackPath = workspace.path.trim()
  if (fallbackPath.length === 0 || !isAbsolutePath(fallbackPath)) {
    return null
  }

  return fallbackPath
}

async function resolveWorkspaceOpenInFileManagerPath(
  workspace: WorkspaceState,
): Promise<string | null> {
  const controlSurfaceInvoke = window.opencoveApi?.controlSurface?.invoke
  if (typeof controlSurfaceInvoke !== 'function') {
    return resolveWorkspaceOpenInFileManagerPathFromFallback(workspace)
  }

  const mountResult = await controlSurfaceInvoke<ListMountsResult>({
    kind: 'query',
    id: 'mount.list',
    payload: { projectId: workspace.id },
  })

  const localMount =
    mountResult.mounts.find(
      mount => mount.endpointId === 'local' && mount.rootPath.trim().length > 0,
    ) ?? null

  if (localMount) {
    return localMount.rootPath
  }

  if (mountResult.mounts.length > 0) {
    return null
  }

  return resolveWorkspaceOpenInFileManagerPathFromFallback(workspace)
}

export function useAppShellWorkspaceActions({
  requestPersistFlush,
  t,
  showMessage,
}: {
  requestPersistFlush: () => void
  t: TranslateFn
  showMessage: (message: string, tone?: 'info' | 'warning' | 'error') => void
}) {
  const handleRemoveWorkspace = useCallback(async (workspaceId: string): Promise<void> => {
    await removeWorkspace(workspaceId)
  }, [])

  const handleSelectWorkspace = useCallback((workspaceId: string): void => {
    const store = useAppStore.getState()
    store.setIsSettingsOpen(false)
    store.setActiveWorkspaceId(workspaceId)
    store.setFocusRequest(null)
  }, [])

  const handleSelectAgentNode = useCallback(
    (workspaceId: string, nodeId: string, options?: { focusInput?: boolean }): void => {
      // Every way to an Agent (card, list, sidebar, system notification) answers it.
      useAgentAttentionStore.getState().acknowledgeNode(workspaceId, nodeId)
      const store = useAppStore.getState()
      store.setIsSettingsOpen(false)
      store.setActiveWorkspaceId(workspaceId)
      store.setFocusRequest(prev => ({
        kind: 'node',
        workspaceId,
        nodeId,
        sequence: (prev?.sequence ?? 0) + 1,
        focusInput: options?.focusInput !== false,
      }))
    },
    [],
  )

  const handleSelectNextAttention = useCallback((): void => {
    const { workspaces, activeWorkspaceId, currentNodeId } = useAppStore.getState()
    const target = resolveNextAttention(workspaces, readAgentsNeedingYou(), {
      workspaceId: activeWorkspaceId,
      nodeId: currentNodeId,
    })
    if (target) {
      handleSelectAgentNode(target.workspaceId, target.nodeId)
      return
    }
    showMessage(t('canvasNavigation.nobodyWaits'))
  }, [handleSelectAgentNode, showMessage, t])

  const handleSelectSpace = useCallback(
    (workspaceId: string, spaceId: string, options?: { keepsCurrentNode?: boolean }): void => {
      const store = useAppStore.getState()
      store.setIsSettingsOpen(false)
      const targetWorkspace =
        store.workspaces.find(workspace => workspace.id === workspaceId) ?? null
      const targetSpace =
        targetWorkspace?.spaces.find(space => space.id === spaceId && !space.parentSpaceId) ?? null

      store.setActiveWorkspaceId(workspaceId)

      if (!targetSpace) {
        store.setFocusRequest(null, options)
        return
      }

      setWorkspaceActiveSpace(workspaceId, spaceId)
      store.setFocusRequest(
        prev => ({
          kind: 'space',
          workspaceId,
          spaceId,
          sequence: (prev?.sequence ?? 0) + 1,
        }),
        options,
      )
    },
    [],
  )

  // Search and the command center act for the project the user is looking at: the same write and
  // request as the sidebar, so a Space that is already active flies too. The sidebar's highlight of
  // the current window is not theirs to change (it was not when they only wrote the Space).
  const handleSelectActiveWorkspaceSpace = useCallback(
    (spaceId: string): void => {
      const { activeWorkspaceId } = useAppStore.getState()
      if (activeWorkspaceId === null) {
        return
      }
      handleSelectSpace(activeWorkspaceId, spaceId, { keepsCurrentNode: true })
    },
    [handleSelectSpace],
  )

  const handleRequestRemoveProject = useCallback((workspaceId: string): void => {
    const store = useAppStore.getState()
    const targetWorkspace = store.workspaces.find(workspace => workspace.id === workspaceId)
    if (!targetWorkspace) {
      store.setProjectContextMenu(null)
      return
    }

    store.setProjectDeleteConfirmation({
      workspaceId: targetWorkspace.id,
      workspaceName: targetWorkspace.name,
    })
    store.setProjectContextMenu(null)
  }, [])

  const handleRequestManageProjectMounts = useCallback((workspaceId: string): void => {
    const store = useAppStore.getState()
    const targetWorkspace = store.workspaces.find(workspace => workspace.id === workspaceId)
    if (!targetWorkspace) {
      store.setProjectContextMenu(null)
      return
    }

    store.setProjectMountManager({ workspaceId: targetWorkspace.id })
    store.setProjectContextMenu(null)
  }, [])

  const handleRequestOpenProjectInFileManager = useCallback(
    (workspaceId: string): void => {
      const store = useAppStore.getState()
      const targetWorkspace = store.workspaces.find(workspace => workspace.id === workspaceId)
      store.setProjectContextMenu(null)

      if (!targetWorkspace) {
        return
      }

      const openPath = window.opencoveApi?.workspace?.openPath
      if (typeof openPath !== 'function') {
        return
      }

      void (async () => {
        try {
          const pathToOpen = await resolveWorkspaceOpenInFileManagerPath(targetWorkspace)
          if (!pathToOpen) {
            showMessage(t('messages.projectNoLocalLocationToOpen'), 'warning')
            return
          }

          await openPath({ path: pathToOpen, openerId: 'finder' })
        } catch (error) {
          showMessage(
            t('messages.projectOpenInFileManagerFailed', { message: toErrorMessage(error) }),
            'error',
          )
        }
      })()
    },
    [showMessage, t],
  )

  const handleReorderWorkspaces = useCallback(
    (activeId: string, overId: string): void => {
      const store = useAppStore.getState()
      if (store.reorderWorkspaces(activeId, overId)) {
        requestPersistFlush()
      }
    },
    [requestPersistFlush],
  )

  const handleReorderWorkspaceRootSpaces = useCallback(
    (workspaceId: string, activeSpaceId: string, overSpaceId: string): void => {
      const store = useAppStore.getState()
      if (store.reorderWorkspaceRootSpaces(workspaceId, activeSpaceId, overSpaceId)) {
        requestPersistFlush()
      }
    },
    [requestPersistFlush],
  )

  const handleReorderWorkspaceSidebarAgents = useCallback(
    (workspaceId: string, activeNodeId: string, overNodeId: string): void => {
      const store = useAppStore.getState()
      if (store.reorderWorkspaceSidebarAgents(workspaceId, activeNodeId, overNodeId)) {
        requestPersistFlush()
      }
    },
    [requestPersistFlush],
  )

  return {
    handleRemoveWorkspace,
    handleSelectWorkspace,
    handleSelectAgentNode,
    handleSelectNextAttention,
    handleSelectSpace,
    handleSelectActiveWorkspaceSpace,
    handleRequestRemoveProject,
    handleRequestManageProjectMounts,
    handleRequestOpenProjectInFileManager,
    handleReorderWorkspaces,
    handleReorderWorkspaceRootSpaces,
    handleReorderWorkspaceSidebarAgents,
  }
}
