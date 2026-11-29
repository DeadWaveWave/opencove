import React from 'react'
import { ViewportPortal, useReactFlow, useStore } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import { useAppStore } from '@app/renderer/shell/store/useAppStore'
import { resolveGitWorktreeApiForMount } from '@contexts/worktree/presentation/renderer/windows/mountAwareGitWorktreeApi'
import type { WorkspaceSpaceRect } from '../../../types'
import type { SpaceVisual } from '../types'
import { toErrorMessage } from '../helpers'
import {
  getBranchNameValidationError,
  getWorktreeApiMethod,
  resolveWorktreeRepoRootPath,
} from '../windows/spaceWorktree.shared'
import {
  getSpaceFrameHandleCursor,
  resolveInteractiveSpaceFrameHandle,
  type SpaceFrameHandleMode,
} from '../../../utils/spaceLayout'
import {
  WorkspaceSpaceBranchRenameDialog,
  type BranchRenameState,
} from './WorkspaceSpaceBranchRenameDialog'
import {
  WorkspaceSpaceRegionItem,
  type WorkspaceSpaceBranchBadge,
} from './WorkspaceSpaceRegionItem'
import { selectDragSurfaceSelectionMode } from '../../terminalNode/reactFlowState'
import {
  normalizeComparablePath,
  resolveClosestWorktree,
  toShortSha,
} from './WorkspaceSpaceRegionsOverlay.helpers'
import {
  resolveGitStatusRepoKey,
  useWorkspaceGitStatusSummary,
} from './WorkspaceSpaceRegionsOverlay.gitStatus'
import {
  toPullRequestKey,
  useWorkspaceSpacePullRequests,
} from './WorkspaceSpaceRegionsOverlay.pullRequests'
import { useWorktreeInfoByPath } from '../../../worktreeInfo/useWorktreeInfo'
import type { CanvasLod } from './canvasLod'
import {
  useCanvasSelection,
  useCanvasUi,
  useCanvasUiCommands,
} from '../../../store/canvasStoreContext'

interface WorkspaceSpaceRegionsOverlayProps {
  workspacePath: string
  spaceVisuals: SpaceVisual[]
  busyOperationBySpaceId?: ReadonlyMap<string, string>
  spaceFramePreview: ReadonlyMap<string, WorkspaceSpaceRect> | null
  openExplorerSpaceId: string | null
  toggleExplorer: (spaceId: string) => void
  handleSpaceDragHandlePointerDown: (
    event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
    spaceId: string,
    options?: { mode?: 'auto' | 'region' },
  ) => void
  commitSpaceRename: (spaceId: string) => void
  activateSpaceTitle: (spaceId: string, lod: CanvasLod) => void
  onOpenSpaceMenu?: (spaceId: string, anchor: { x: number; y: number }) => void
}

export function WorkspaceSpaceRegionsOverlay({
  workspacePath,
  spaceVisuals,
  busyOperationBySpaceId = new Map(),
  spaceFramePreview,
  openExplorerSpaceId,
  toggleExplorer,
  handleSpaceDragHandlePointerDown,
  commitSpaceRename,
  activateSpaceTitle,
  onOpenSpaceMenu,
}: WorkspaceSpaceRegionsOverlayProps): React.JSX.Element {
  const { t } = useTranslation()
  const ui = useCanvasUiCommands()
  const editingSpaceId = useCanvasUi(state => state.spaceRename?.spaceId ?? null)
  const spaceRenameDraft = useCanvasUi(state => state.spaceRename?.draft ?? '')
  const selectedSpaceIds = useCanvasSelection(selection => selection.spaceIds)
  const reactFlow = useReactFlow()
  const isDragSurfaceSelectionMode = useStore(selectDragSurfaceSelectionMode)
  const selectedSpaceIdSet = React.useMemo(() => new Set(selectedSpaceIds), [selectedSpaceIds])
  const branchRenameInputRef = React.useRef<HTMLInputElement | null>(null)
  const [refreshNonce, setRefreshNonce] = React.useState(0)
  const [branchRename, setBranchRename] = React.useState<BranchRenameState | null>(null)

  const mountIds = React.useMemo(() => {
    const unique = new Set<string>()
    spaceVisuals.forEach(space => {
      const mountId = space.targetMountId?.trim() ?? ''
      if (mountId.length > 0) {
        unique.add(mountId)
      }
    })

    return [...unique].sort((left, right) => left.localeCompare(right))
  }, [spaceVisuals])

  const mountIdsKey = React.useMemo(() => mountIds.join('|'), [mountIds])

  const worktreeDirectoriesKey = React.useMemo(() => {
    const unique = new Set<string>()
    spaceVisuals.forEach(space => {
      const normalized = normalizeComparablePath(space.directoryPath)
      if (normalized.length > 0) {
        unique.add(normalized)
      }
    })

    return [...unique].sort((left, right) => left.localeCompare(right)).join('|')
  }, [spaceVisuals])

  const githubPullRequestsEnabled = useAppStore(
    state => state.agentSettings.githubPullRequestsEnabled,
  )

  const worktreeInfoByPath = useWorktreeInfoByPath({
    repoPath: workspacePath,
    mountIdsKey,
    refreshKey: `${refreshNonce}\n${worktreeDirectoriesKey}`,
  })

  const worktrees = React.useMemo(() => [...worktreeInfoByPath.values()], [worktreeInfoByPath])

  const worktreeRepoRootPath = React.useMemo(
    () => resolveWorktreeRepoRootPath(workspacePath, worktrees),
    [workspacePath, worktrees],
  )

  const normalizedWorkspacePath = React.useMemo(
    () => normalizeComparablePath(worktreeRepoRootPath),
    [worktreeRepoRootPath],
  )

  const changedFilesByRepoKey = useWorkspaceGitStatusSummary({
    workspacePath: worktreeRepoRootPath,
    normalizedWorkspacePath,
    spaceVisuals,
    worktreeInfoByPath,
    refreshNonce,
  })

  const pullRequestsByKey = useWorkspaceSpacePullRequests({
    githubPullRequestsEnabled,
    spaceVisuals,
    worktrees,
    normalizedWorkspacePath,
    selectedSpaceIdSet,
    openExplorerSpaceId,
    worktreeRepoRootPath,
  })

  const orderedSpaceVisuals = React.useMemo(() => {
    return [...spaceVisuals].sort((left, right) => {
      const leftDepth = left.parentSpaceId ? 1 : 0
      const rightDepth = right.parentSpaceId ? 1 : 0
      if (leftDepth !== rightDepth) {
        return leftDepth - rightDepth
      }

      if (left.sortOrder !== right.sortOrder) {
        return left.sortOrder - right.sortOrder
      }

      return left.name.localeCompare(right.name, undefined, { sensitivity: 'base' })
    })
  }, [spaceVisuals])

  React.useEffect(() => {
    if (!branchRename?.spaceId) {
      return
    }

    branchRenameInputRef.current?.focus()
    branchRenameInputRef.current?.select()
  }, [branchRename?.spaceId])

  React.useEffect(() => {
    if (!branchRename?.spaceId) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !branchRename.isSubmitting) {
        event.preventDefault()
        setBranchRename(null)
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [branchRename?.isSubmitting, branchRename?.spaceId])

  const closeBranchRename = React.useCallback(() => {
    setBranchRename(previous => (previous?.isSubmitting ? previous : null))
  }, [])

  const changeBranchName = React.useCallback((nextName: string) => {
    setBranchRename(previous => (previous ? { ...previous, nextName, error: null } : previous))
  }, [])

  const submitBranchRename = React.useCallback(async () => {
    if (!branchRename) {
      return
    }

    const nextName = branchRename.nextName.trim()
    const validationError = getBranchNameValidationError(nextName, t)
    if (validationError) {
      setBranchRename(previous =>
        previous
          ? {
              ...previous,
              error: validationError,
            }
          : previous,
      )
      return
    }

    if (nextName === branchRename.currentName) {
      setBranchRename(previous =>
        previous
          ? {
              ...previous,
              error: t('branchRenameDialog.unchanged'),
            }
          : previous,
      )
      return
    }

    setBranchRename(previous =>
      previous
        ? {
            ...previous,
            nextName,
            isSubmitting: true,
            error: null,
          }
        : previous,
    )

    try {
      const renameBranch = getWorktreeApiMethod(
        resolveGitWorktreeApiForMount(branchRename.targetMountId),
        'renameBranch',
        t,
      )
      await renameBranch({
        repoPath: worktreeRepoRootPath,
        worktreePath: branchRename.worktreePath,
        currentName: branchRename.currentName,
        nextName,
      })

      setBranchRename(null)
      setRefreshNonce(previous => previous + 1)
    } catch (renameError) {
      setBranchRename(previous =>
        previous
          ? {
              ...previous,
              isSubmitting: false,
              error: toErrorMessage(renameError),
            }
          : previous,
      )
    }
  }, [branchRename, t, worktreeRepoRootPath])

  const updateHandleCursor = React.useCallback(
    (
      event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
      rect: WorkspaceSpaceRect,
      mode: SpaceFrameHandleMode,
    ): void => {
      const point = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      })
      const handle = resolveInteractiveSpaceFrameHandle({
        rect,
        point,
        zoom: reactFlow.getZoom(),
        mode,
      })
      event.currentTarget.style.cursor = getSpaceFrameHandleCursor(handle)
    },
    [reactFlow],
  )

  return (
    <>
      <ViewportPortal>
        {orderedSpaceVisuals.map(space => {
          const normalizedDirectoryPath = normalizeComparablePath(space.directoryPath)
          const resolvedRect = spaceFramePreview?.get(space.id) ?? space.rect
          const isSelected = selectedSpaceIdSet.has(space.id)
          const isExplorerOpen = openExplorerSpaceId === space.id
          const resolvedWorktreeInfo = resolveClosestWorktree(worktrees, space.directoryPath)
          const normalizedResolvedWorktreePath = resolvedWorktreeInfo
            ? normalizeComparablePath(resolvedWorktreeInfo.path)
            : null
          const isWorkspaceRootWorktree =
            normalizedResolvedWorktreePath !== null &&
            normalizedResolvedWorktreePath === normalizedWorkspacePath

          const shouldShowRepoSummary = !isWorkspaceRootWorktree || isSelected

          const resolvedBranchBadge: WorkspaceSpaceBranchBadge | null =
            shouldShowRepoSummary && resolvedWorktreeInfo
              ? resolvedWorktreeInfo.branch
                ? {
                    kind: t('worktree.branch'),
                    value: resolvedWorktreeInfo.branch,
                    title: resolvedWorktreeInfo.branch,
                  }
                : resolvedWorktreeInfo.head
                  ? {
                      kind: t('worktree.detached'),
                      value: toShortSha(resolvedWorktreeInfo.head),
                      title: resolvedWorktreeInfo.head,
                    }
                  : null
              : null

          const branchKey = shouldShowRepoSummary
            ? (resolvedWorktreeInfo?.branch?.trim() ?? '')
            : ''
          const pullRequestKey =
            shouldShowRepoSummary && branchKey.length > 0
              ? toPullRequestKey(space.targetMountId, branchKey)
              : ''
          const resolvedPullRequestSummary =
            pullRequestKey.length > 0 ? (pullRequestsByKey[pullRequestKey] ?? null) : null

          const statusRepoKey = resolveGitStatusRepoKey({
            normalizedDirectoryPath,
            normalizedWorkspacePath,
            normalizedWorktreePath: normalizedResolvedWorktreePath,
          })
          const resolvedChangedFileCount = shouldShowRepoSummary
            ? (changedFilesByRepoKey.get(statusRepoKey) ?? null)
            : null
          const allowBranchRename = Boolean(resolvedWorktreeInfo && !isWorkspaceRootWorktree)

          return (
            <WorkspaceSpaceRegionItem
              key={space.id}
              space={space}
              resolvedRect={resolvedRect}
              isSelected={isSelected}
              isExplorerOpen={isExplorerOpen}
              isDragSurfaceSelectionMode={isDragSurfaceSelectionMode}
              githubPullRequestsEnabled={githubPullRequestsEnabled}
              busyOperationLabel={
                branchRename?.spaceId === space.id && branchRename.isSubmitting
                  ? t('branchRenameDialog.renaming')
                  : (busyOperationBySpaceId.get(space.id) ?? null)
              }
              editingSpaceId={editingSpaceId}
              spaceRenameDraft={spaceRenameDraft}
              onSpaceRenameDraftChange={ui.setSpaceRenameDraft}
              commitSpaceRename={commitSpaceRename}
              cancelSpaceRename={ui.cancelSpaceRename}
              activateSpaceTitle={activateSpaceTitle}
              handleSpaceDragHandlePointerDown={handleSpaceDragHandlePointerDown}
              updateHandleCursor={updateHandleCursor}
              resolvedWorktreeInfo={resolvedWorktreeInfo}
              allowBranchRename={allowBranchRename}
              resolvedChangedFileCount={resolvedChangedFileCount}
              resolvedBranchBadge={resolvedBranchBadge}
              resolvedPullRequestSummary={resolvedPullRequestSummary}
              onStartBranchRename={({ spaceId, spaceName, worktreePath, branchName, anchor }) => {
                setBranchRename({
                  spaceId,
                  spaceName,
                  worktreePath,
                  targetMountId: space.targetMountId,
                  currentName: branchName,
                  nextName: branchName,
                  isSubmitting: false,
                  error: null,
                  anchor,
                })
              }}
              onToggleExplorer={toggleExplorer}
              onOpenSpaceMenu={onOpenSpaceMenu}
            />
          )
        })}
      </ViewportPortal>

      <WorkspaceSpaceBranchRenameDialog
        branchRename={branchRename}
        branchRenameInputRef={branchRenameInputRef}
        onBranchNameChange={changeBranchName}
        closeBranchRename={closeBranchRename}
        submitBranchRename={submitBranchRename}
      />
    </>
  )
}
