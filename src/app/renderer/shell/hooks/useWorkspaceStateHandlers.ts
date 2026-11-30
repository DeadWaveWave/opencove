import { useCallback } from 'react'
import {
  removeWorkspaceSpaceArchiveRecord,
  setWorkspaceActiveSpace,
  setWorkspaceMinimapVisible,
} from '@contexts/workspace/presentation/renderer'
import { useAppStore } from '../store/useAppStore'

// Handlers that act for "the workspace the user is looking at" read it when they run.
export function useWorkspaceStateHandlers({
  requestPersistFlush,
}: {
  requestPersistFlush: () => void
}): {
  handleWorkspaceMinimapVisibilityChange: (isVisible: boolean) => void
  handleWorkspaceActiveSpaceChange: (spaceId: string | null) => void
  handleWorkspaceSpaceArchiveRecordRemove: (recordId: string) => void
  handleAnyWorkspaceWorktreesRootChange: (workspaceId: string, worktreesRoot: string) => void
  handleAnyWorkspaceEnvironmentVariablesChange: (
    workspaceId: string,
    environmentVariables: Record<string, string>,
  ) => void
} {
  const handleWorkspaceMinimapVisibilityChange = useCallback((isVisible: boolean): void => {
    const { activeWorkspaceId } = useAppStore.getState()
    if (activeWorkspaceId) {
      setWorkspaceMinimapVisible(activeWorkspaceId, isVisible)
    }
  }, [])

  const handleWorkspaceActiveSpaceChange = useCallback((spaceId: string | null): void => {
    const { activeWorkspaceId } = useAppStore.getState()
    if (activeWorkspaceId) {
      setWorkspaceActiveSpace(activeWorkspaceId, spaceId)
    }
  }, [])

  const handleWorkspaceSpaceArchiveRecordRemove = useCallback((recordId: string): void => {
    const { activeWorkspaceId } = useAppStore.getState()
    if (activeWorkspaceId) {
      removeWorkspaceSpaceArchiveRecord(activeWorkspaceId, recordId)
    }
  }, [])

  const handleAnyWorkspaceWorktreesRootChange = useCallback(
    (workspaceId: string, worktreesRoot: string): void => {
      useAppStore.getState().setWorkspaceWorktreesRoot(workspaceId, worktreesRoot)
      requestPersistFlush()
    },
    [requestPersistFlush],
  )

  const handleAnyWorkspaceEnvironmentVariablesChange = useCallback(
    (workspaceId: string, environmentVariables: Record<string, string>): void => {
      useAppStore.getState().setWorkspaceEnvironmentVariables(workspaceId, environmentVariables)
      requestPersistFlush()
    },
    [requestPersistFlush],
  )

  return {
    handleWorkspaceMinimapVisibilityChange,
    handleWorkspaceActiveSpaceChange,
    handleWorkspaceSpaceArchiveRecordRemove,
    handleAnyWorkspaceWorktreesRootChange,
    handleAnyWorkspaceEnvironmentVariablesChange,
  }
}
