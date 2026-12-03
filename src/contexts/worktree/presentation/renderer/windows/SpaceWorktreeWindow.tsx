import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { CreateGitWorktreeBranchMode, GitWorktreeInfo } from '@shared/contracts/dto'
import { SpaceWorktreeGuardWindow, type SpaceWorktreeGuardState } from './SpaceWorktreeGuardWindow'
import { SpaceWorktreeWindowDialog } from './SpaceWorktreeWindowDialog'
import {
  type BranchMode,
  getBranchNameValidationError,
  getWorktreeApiMethod,
  removeArchiveWorktreesInOrder,
  type PendingOperation,
  type SpaceWorktreeViewMode,
  type UpdateSpaceDirectoryOptions,
} from './spaceWorktree.shared'
import { resolveSpaceMountContext } from '@contexts/space/application/resolveSpaceMountContext'
import { listProjectMountsForWorktree } from './mountAwareGitWorktreeApi'
import { useSpaceWorktreeGuardActions } from './useSpaceWorktreeGuardActions'
import { useSpaceWorktreeDerivedState } from './useSpaceWorktreeDerivedState'
import { useSpaceWorktreePanelHandlers } from './useSpaceWorktreePanelHandlers'
import { useSpaceWorktreeRefresh } from './useSpaceWorktreeRefresh'
import { useSpaceWorktreeSuggestNames } from './useSpaceWorktreeSuggestNames'
import { buildArchiveWarningMessage } from './spaceWorktreeWarnings'
import { toSpaceWorktreeErrorMessage } from './spaceWorktreeErrorMessage'
import { useSpaceWorktreeArchiveState } from './useSpaceWorktreeArchiveState'
import type { SpaceWorktreeWindowProps } from './SpaceWorktreeWindow.types'
export function SpaceWorktreeWindow({
  spaceId,
  workspaceId,
  initialViewMode = 'create',
  anchor = { x: 24, y: 24 },
  operationPhase = 'draft',
  spaces,
  nodes,
  workspacePath,
  worktreesRoot,
  agentSettings,
  onClose,
  onOperationPhaseChange,
  onShowMessage,
  onAppendSpaceArchiveRecord,
  onUpdateSpaceDirectory,
  getBlockingNodes,
  closeNodesById,
}: SpaceWorktreeWindowProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const [viewMode, setViewMode] = useState<SpaceWorktreeViewMode>(initialViewMode)
  const [branches, setBranches] = useState<string[]>([])
  const [currentBranch, setCurrentBranch] = useState<string | null>(null)
  const [changedFileCount, setChangedFileCount] = useState(0)
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [branchMode, setBranchMode] = useState<BranchMode>('new')
  const [newBranchName, setNewBranchName] = useState('')
  const [startPoint, setStartPoint] = useState('HEAD')
  const [existingBranchName, setExistingBranchName] = useState('')
  const [isSuggesting, setIsSuggesting] = useState(false)
  const [deleteWorktreeOnArchive, setDeleteWorktreeOnArchive] = useState(
    agentSettings.archiveSpaceDeleteWorktreeByDefault,
  )
  const [deleteBranchOnArchive, setDeleteBranchOnArchive] = useState(false)
  const [forceArchiveConfirmed, setForceArchiveConfirmed] = useState(false)
  const [guard, setGuard] = useState<
    (SpaceWorktreeGuardState & { pending: PendingOperation; spaceId: string }) | null
  >(null)
  const {
    archiveCounts,
    archiveScope,
    branchesWithWorktrees,
    currentWorktree,
    hasOwnWorktree,
    isSpaceOnWorkspaceRoot,
    ownWorktree,
    resolvedInitialViewMode,
    resolvedWorktreesRoot,
    space,
    spaceTasks,
    statusPath,
    worktreeEligibility,
    worktreeApi,
    worktreeRepoRootPath,
    worktreeSpacesInScope,
  } = useSpaceWorktreeDerivedState({
    spaceId,
    spaces,
    worktrees,
    nodes,
    workspacePath,
    worktreesRoot,
    initialViewMode,
  })

  const refresh = useSpaceWorktreeRefresh({
    worktreeApi,
    workspacePath,
    statusPath,
    setIsLoading,
    setError,
    setBranches,
    setCurrentBranch,
    setChangedFileCount,
    setWorktrees,
    setExistingBranchName,
    setStartPoint,
  })

  const spaceIdentity = space?.id ?? null
  const latestSpaceRef = useRef(space)
  useEffect(() => {
    latestSpaceRef.current = space
  }, [space])

  useEffect(() => {
    if (!spaceId || !spaceIdentity) {
      return
    }

    setViewMode(resolvedInitialViewMode)
    setBranches([])
    setCurrentBranch(null)
    setChangedFileCount(0)
    setWorktrees([])
    setBranchMode('new')
    setNewBranchName('')
    setStartPoint('HEAD')
    setExistingBranchName('')
    setIsSuggesting(false)
    setIsMutating(false)
    setDeleteWorktreeOnArchive(agentSettings.archiveSpaceDeleteWorktreeByDefault)
    setDeleteBranchOnArchive(agentSettings.archiveSpaceDeleteBranchByDefault)
    setForceArchiveConfirmed(false)
    setGuard(null)
    setError(null)

    void refresh()
  }, [
    agentSettings.archiveSpaceDeleteBranchByDefault,
    agentSettings.archiveSpaceDeleteWorktreeByDefault,
    refresh,
    resolvedInitialViewMode,
    spaceId,
    spaceIdentity,
  ])

  useEffect(() => {
    if (changedFileCount === 0) {
      setForceArchiveConfirmed(false)
    }
  }, [changedFileCount])

  const getWorktreeEligibilityError = useCallback((): string | null => {
    switch (worktreeEligibility.reason) {
      case 'already_worktree':
        return t('worktree.createBlockedAlreadyWorktree')
      case 'worktree_ancestor':
        return t('worktree.createBlockedAncestorWorktree', {
          name: worktreeEligibility.ancestorWorktree?.space.name ?? t('worktree.workspaceRoot'),
        })
      case 'worktree_descendant':
        return t('worktree.createBlockedDescendantWorktree', {
          name: worktreeEligibility.descendantWorktree?.space.name ?? t('worktree.workspaceRoot'),
        })
      case 'space_not_found':
        return t('worktree.createBlockedSpaceMissing')
      case null:
        return null
      default:
        return null
    }
  }, [t, worktreeEligibility])

  const queueGuardIfNeeded = useCallback(
    (pending: PendingOperation, label: string): boolean => {
      if (!space) {
        return false
      }

      const blocking = getBlockingNodes(space.id)
      if (blocking.agentNodeIds.length === 0 && blocking.terminalNodeIds.length === 0) {
        return false
      }

      setGuard({
        spaceId: space.id,
        spaceName: space.name,
        agentCount: blocking.agentNodeIds.length,
        terminalCount: blocking.terminalNodeIds.length,
        pendingLabel: label,
        allowMarkMismatch: pending.kind === 'create',
        isBusy: false,
        error: null,
        pending,
      })

      return true
    },
    [getBlockingNodes, space],
  )

  const executePendingOperation = useCallback(
    async (
      targetSpaceId: string,
      pending: PendingOperation,
      options?: UpdateSpaceDirectoryOptions,
    ) => {
      if (pending.kind === 'create') {
        const createWorktree = getWorktreeApiMethod(worktreeApi, 'create', t)
        const created = await createWorktree({
          repoPath: worktreeRepoRootPath,
          worktreesRoot: pending.worktreesRoot,
          branchMode: pending.branchMode,
        })

        const resolvedSpaceName =
          created.worktree.branch?.trim() || pending.branchMode.name.trim() || undefined
        // Only a LOCAL binding is cleared with the directory. A Worker's binding is never cleared by a
        // directory write (#892). Without a `mount.list` answer (it fails or times out) nothing is
        // cleared and the mount repair clears a local binding later. The Space is read after the
        // wait: it may have been rebound meanwhile.
        const mounts = space?.targetMountId ? await listProjectMountsForWorktree(workspaceId) : null
        const currentSpace = latestSpaceRef.current ?? space
        const targetMountOptions =
          currentSpace &&
          mounts &&
          resolveSpaceMountContext({
            space: { ...currentSpace, directoryPath: created.worktree.path },
            workspacePath,
            mounts,
          }).repair?.targetMountId === null
            ? { targetMountId: null }
            : {}

        onUpdateSpaceDirectory(targetSpaceId, created.worktree.path, {
          ...options,
          ...targetMountOptions,
          renameSpaceTo: resolvedSpaceName,
        })
        await refresh()
        return
      }

      const nextUpdateOptions =
        pending.archiveSpace || options?.markNodeDirectoryMismatch
          ? {
              ...options,
              archiveSpace: pending.archiveSpace || undefined,
            }
          : options

      const removedWorktreeResults =
        pending.worktreeCleanups.length > 0
          ? await removeArchiveWorktreesInOrder({
              cleanups: pending.worktreeCleanups,
              force: pending.force,
              removeWorktree: getWorktreeApiMethod(worktreeApi, 'remove', t),
              repoPath: worktreeRepoRootPath,
            })
          : []

      onUpdateSpaceDirectory(targetSpaceId, worktreeRepoRootPath, nextUpdateOptions)
      setDeleteBranchOnArchive(false)
      await refresh()

      for (const removedWorktreeResult of removedWorktreeResults) {
        const warningMessage = buildArchiveWarningMessage(removedWorktreeResult, t)
        if (warningMessage) {
          onShowMessage?.(warningMessage, 'warning')
        }
      }
    },
    [
      onShowMessage,
      onUpdateSpaceDirectory,
      refresh,
      space,
      t,
      workspaceId,
      workspacePath,
      worktreeApi,
      worktreeRepoRootPath,
    ],
  )

  const runOperation = useCallback(
    async (pending: PendingOperation, label: string) => {
      if (!space) {
        return
      }

      setError(null)
      if (queueGuardIfNeeded(pending, label)) {
        return
      }

      setIsMutating(true)
      onOperationPhaseChange?.('running')
      let shouldClose = false
      try {
        await executePendingOperation(space.id, pending)
        shouldClose = pending.kind === 'create' || pending.kind === 'archive'
      } catch (operationError) {
        setError(toSpaceWorktreeErrorMessage(operationError, t))
        onOperationPhaseChange?.('error')
      } finally {
        setIsMutating(false)
      }

      if (shouldClose) {
        onClose()
      }
    },
    [executePendingOperation, onClose, onOperationPhaseChange, queueGuardIfNeeded, space, t],
  )

  const { applyPendingWithMismatch, applyPendingByClosingAll } = useSpaceWorktreeGuardActions({
    guard,
    setGuard,
    getBlockingNodes,
    closeNodesById,
    executePendingOperation,
    onClose,
    onOperationPhaseChange,
  })

  const handleSuggestNames = useSpaceWorktreeSuggestNames({
    space,
    spaceNotes: '',
    spaceTasks,
    agentSettings,
    workspacePath,
    worktreeApi,
    setIsSuggesting,
    setError,
    setNewBranchName,
  })

  const handleCreate = useCallback(async () => {
    if (!space) {
      return
    }

    if (!worktreeEligibility.canCreate) {
      setError(getWorktreeEligibilityError())
      return
    }

    const branchModePayload: CreateGitWorktreeBranchMode =
      branchMode === 'existing'
        ? { kind: 'existing', name: existingBranchName.trim() }
        : {
            kind: 'new',
            name: newBranchName.trim(),
            startPoint: startPoint.trim().length > 0 ? startPoint.trim() : 'HEAD',
          }

    const branchValidationError = getBranchNameValidationError(branchModePayload.name, t)
    if (branchValidationError) {
      setError(branchValidationError)
      return
    }

    await runOperation(
      {
        kind: 'create',
        worktreesRoot: resolvedWorktreesRoot,
        branchMode: branchModePayload,
      },
      t('worktree.createAndBind'),
    )
  }, [
    branchMode,
    existingBranchName,
    getWorktreeEligibilityError,
    newBranchName,
    resolvedWorktreesRoot,
    runOperation,
    space,
    startPoint,
    t,
    worktreeEligibility.canCreate,
  ])

  const {
    descendantWorktreeCleanups,
    handleArchive,
    handleDescendantDeleteBranchOnArchiveChange,
    handleDescendantDeleteWorktreeOnArchiveChange,
  } = useSpaceWorktreeArchiveState({
    agentSettings,
    archiveScope,
    changedFileCount,
    closeNodesById,
    currentBranch,
    currentWorktree,
    deleteBranchOnArchive,
    deleteWorktreeOnArchive,
    executePendingOperation,
    forceArchiveConfirmed,
    getBlockingNodes,
    hasOwnWorktree,
    isSpaceOnWorkspaceRoot,
    nodes,
    onAppendSpaceArchiveRecord,
    onClose,
    onOperationPhaseChange,
    ownWorktree,
    setError,
    setIsMutating,
    space,
    worktreeRepoRootPath,
    worktreeSpacesInScope,
  })
  const panelHandlers = useSpaceWorktreePanelHandlers({
    setError,
    setDeleteWorktreeOnArchive,
    setDeleteBranchOnArchive,
    setForceArchiveConfirmed,
    setBranchMode,
    setNewBranchName,
    setStartPoint,
    setExistingBranchName,
    handleSuggestNames,
    handleCreate,
    handleArchive,
  })
  if (!space) {
    return null
  }
  return (
    <>
      {!isMutating && operationPhase !== 'running' && !guard ? (
        <SpaceWorktreeWindowDialog
          anchor={anchor}
          space={space}
          isSpaceOnWorkspaceRoot={isSpaceOnWorkspaceRoot}
          currentWorktree={currentWorktree}
          viewMode={viewMode}
          isBusy={isLoading || isMutating}
          isMutating={isMutating}
          isSuggesting={isSuggesting}
          branches={branches}
          branchesWithWorktrees={branchesWithWorktrees}
          currentBranch={currentBranch}
          changedFileCount={changedFileCount}
          branchMode={branchMode}
          newBranchName={newBranchName}
          startPoint={startPoint}
          existingBranchName={existingBranchName}
          deleteWorktreeOnArchive={deleteWorktreeOnArchive}
          deleteBranchOnArchive={deleteBranchOnArchive}
          forceArchiveConfirmed={forceArchiveConfirmed}
          archiveAgentCount={archiveCounts.agentCount}
          archiveTerminalCount={archiveCounts.terminalCount}
          archiveTaskCount={archiveCounts.taskCount}
          archiveNoteCount={archiveCounts.noteCount}
          archiveHasOwnWorktree={hasOwnWorktree}
          archiveDescendantWorktrees={descendantWorktreeCleanups}
          error={error}
          guardIsBusy={false}
          onBackdropClose={onClose}
          onClose={onClose}
          onBranchModeChange={panelHandlers.onBranchModeChange}
          onNewBranchNameChange={panelHandlers.onNewBranchNameChange}
          onStartPointChange={panelHandlers.onStartPointChange}
          onExistingBranchNameChange={panelHandlers.onExistingBranchNameChange}
          onSuggestNames={panelHandlers.onSuggestNames}
          onCreate={panelHandlers.onCreate}
          onDeleteWorktreeOnArchiveChange={panelHandlers.onDeleteWorktreeOnArchiveChange}
          onDeleteBranchOnArchiveChange={panelHandlers.onDeleteBranchOnArchiveChange}
          onDescendantDeleteWorktreeOnArchiveChange={handleDescendantDeleteWorktreeOnArchiveChange}
          onDescendantDeleteBranchOnArchiveChange={handleDescendantDeleteBranchOnArchiveChange}
          onForceArchiveConfirmedChange={panelHandlers.onForceArchiveConfirmedChange}
          onArchive={panelHandlers.onArchive}
          onCloseOnly={panelHandlers.onCloseOnly}
        />
      ) : null}
      {guard && !guard.isBusy && operationPhase !== 'running' ? (
        <SpaceWorktreeGuardWindow
          anchor={anchor}
          guard={guard}
          onCancel={() => {
            setGuard(null)
          }}
          onMarkMismatchAndContinue={() => {
            void applyPendingWithMismatch()
          }}
          onCloseAllAndContinue={() => {
            void applyPendingByClosingAll()
          }}
        />
      ) : null}
    </>
  )
}
