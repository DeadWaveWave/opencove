import React from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import { FoldIcon, FolderIcon, MoreIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { GitHubPullRequestSummary, GitWorktreeInfo } from '@shared/contracts/dto'
import type { WorkspaceSpaceRect } from '../../../types'
import { useWorkspaceCollapse } from '../collapse/WorkspaceCollapseContext'
import type { SpaceVisual } from '../types'
import { CANVAS_LOD_ATTRIBUTE } from './canvasLod'
import type { SpaceBranchBadge } from './spaceBranchBadge'
import { usePressOrDrag } from './usePressOrDrag'

type DragPointerDown = (
  event: React.PointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>,
  spaceId: string,
  options?: { mode?: 'move' },
) => void

export interface WorkspaceSpaceCaptionProps {
  space: SpaceVisual
  rect: WorkspaceSpaceRect
  /** Free height above the Space, in canvas px; null when nothing is above it. */
  headroom: number | null
  isSelected: boolean
  isExplorerOpen: boolean
  isRenaming: boolean
  renameDraft: string
  branchBadge: SpaceBranchBadge | null
  worktree: GitWorktreeInfo | null
  allowBranchRename: boolean
  changedFileCount: number | null
  pullRequest: GitHubPullRequestSummary | null
  onRenameDraftChange: (draft: string) => void
  onCommitRename: (spaceId: string) => void
  onCancelRename: () => void
  onStartRename: (spaceId: string) => void
  onFocusSpace: (spaceId: string) => void
  onDragPointerDown: DragPointerDown
  onStartBranchRename: (payload: {
    spaceId: string
    spaceName: string
    worktreePath: string
    branchName: string
    anchor: { x: number; y: number }
  }) => void
  onToggleExplorer: (spaceId: string) => void
  onOpenSpaceMenu: (spaceId: string, anchor: { x: number; y: number }) => void
}

function stopPropagation(event: React.SyntheticEvent): void {
  event.stopPropagation()
}

/** Below an element, where a menu or a small dialog opens from it. */
function anchorBelow(element: Element, gap: number): { x: number; y: number } {
  const rect = element.getBoundingClientRect()
  return { x: Math.round(rect.left), y: Math.round(rect.bottom + gap) }
}

function CaptionRenameInput({
  spaceId,
  draft,
  onDraftChange,
  onCommit,
  onCancel,
}: {
  spaceId: string
  draft: string
  onDraftChange: (draft: string) => void
  onCommit: (spaceId: string) => void
  onCancel: () => void
}): React.JSX.Element {
  const inputRef = React.useRef<HTMLInputElement>(null)
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => window.cancelAnimationFrame(frame)
  }, [])
  return (
    <input
      ref={inputRef}
      className="workspace-space-caption__input nodrag nopan nowheel"
      data-testid={`workspace-space-label-input-${spaceId}`}
      value={draft}
      onPointerDown={stopPropagation}
      onMouseDown={stopPropagation}
      onClick={stopPropagation}
      onChange={event => {
        onDraftChange(event.target.value)
      }}
      onBlur={() => {
        onCommit(spaceId)
      }}
      onKeyDown={event => {
        // Enter and Escape belong to the input method while it composes.
        if (event.nativeEvent.isComposing) {
          return
        }

        if (event.key === 'Enter') {
          event.preventDefault()
          onCommit(spaceId)
          return
        }

        if (event.key === 'Escape') {
          event.preventDefault()
          onCancel()
        }
      }}
    />
  )
}

/**
 * A Space's caption above its top left corner: colour square, name, branch, and at the right end
 * the Space's few actions, which appear when the caption is reached or the Space is selected. It is
 * laid out in screen px at every zoom, never wider than its Space, and lives in a layer above the
 * windows, so a caption that has to sink into its own frame stays readable. Dragging it moves the
 * Space. The name renames the Space, or flies to it from far away, where nothing in it can be read.
 */
export function WorkspaceSpaceCaption({
  space,
  rect,
  headroom,
  isSelected,
  isExplorerOpen,
  isRenaming,
  renameDraft,
  branchBadge,
  worktree,
  allowBranchRename,
  changedFileCount,
  pullRequest,
  onRenameDraftChange,
  onCommitRename,
  onCancelRename,
  onStartRename,
  onFocusSpace,
  onDragPointerDown,
  onStartBranchRename,
  onToggleExplorer,
  onOpenSpaceMenu,
}: WorkspaceSpaceCaptionProps): React.JSX.Element {
  const { t } = useTranslation()
  const { collapseAndArrange } = useWorkspaceCollapse()
  const press = usePressOrDrag()
  const branchName = worktree?.branch ?? null
  const changedFiles =
    changedFileCount !== null && Number.isFinite(changedFileCount)
      ? Math.max(0, Math.floor(changedFileCount))
      : null
  const pullRequestLabel = pullRequest ? `${pullRequest.title} (#${pullRequest.number})` : ''
  const filesHint =
    changedFiles === null
      ? t('spaceActions.openExplorer')
      : `${t('spaceActions.openExplorer')} · ${
          changedFiles === 0
            ? t('worktree.clean')
            : t('worktree.changedFiles', { count: changedFiles })
        }`

  return (
    <div
      className="workspace-space-caption"
      data-testid={`workspace-space-caption-${space.id}`}
      data-selected={isSelected || undefined}
      data-renaming={isRenaming || undefined}
      data-cove-label-color={space.labelColor ?? undefined}
      style={
        {
          transform: `translate(${rect.x}px, ${rect.y}px)`,
          width: rect.width,
          height: rect.height,
          ...(headroom === null ? {} : { '--cove-space-caption-headroom': `${headroom}px` }),
        } as React.CSSProperties
      }
    >
      <div className="workspace-space-caption__track">
        <div
          className="workspace-space-caption__row nodrag nopan"
          onPointerDown={event => {
            press.start(event)
            onDragPointerDown(event, space.id, { mode: 'move' })
          }}
          onClick={stopPropagation}
        >
          <span className="workspace-space-caption__square" aria-hidden="true" />
          {isRenaming ? (
            <CaptionRenameInput
              spaceId={space.id}
              draft={renameDraft}
              onDraftChange={onRenameDraftChange}
              onCommit={onCommitRename}
              onCancel={onCancelRename}
            />
          ) : (
            <>
              <div className="workspace-space-caption__text">
                <Button
                  variant="ghost"
                  size="sm"
                  className="workspace-space-caption__name"
                  data-testid={`workspace-space-label-${space.id}`}
                  onClick={event => {
                    event.stopPropagation()
                    if (!press.isPress(event)) {
                      return
                    }
                    const far =
                      event.currentTarget
                        .closest('.workspace-canvas')
                        ?.getAttribute(CANVAS_LOD_ATTRIBUTE) === 'far'
                    if (far) {
                      onFocusSpace(space.id)
                    } else {
                      onStartRename(space.id)
                    }
                  }}
                >
                  <span data-cove-part="space-title">{space.name}</span>
                </Button>
                {branchBadge && branchName && worktree && allowBranchRename ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="workspace-space-caption__branch"
                    data-testid={`workspace-space-worktree-branch-${space.id}`}
                    data-branch-kind="branch"
                    aria-label={`${branchBadge.kind} ${branchBadge.value}`}
                    onClick={event => {
                      event.stopPropagation()
                      if (press.isPress(event)) {
                        onStartBranchRename({
                          spaceId: space.id,
                          spaceName: space.name,
                          worktreePath: worktree.path,
                          branchName,
                          anchor: anchorBelow(event.currentTarget, 6),
                        })
                      }
                    }}
                  >
                    {branchBadge.value}
                  </Button>
                ) : branchBadge ? (
                  <span
                    className="workspace-space-caption__branch"
                    data-testid={`workspace-space-worktree-branch-${space.id}`}
                    data-branch-kind={branchName ? 'branch' : 'detached'}
                  >
                    {branchName ? null : (
                      <span className="workspace-space-caption__branch-kind">
                        {branchBadge.kind}
                      </span>
                    )}
                    {branchBadge.value}
                  </span>
                ) : null}
                {pullRequest?.ref.url ? (
                  <Tooltip content={pullRequestLabel} describe={false}>
                    <a
                      className="workspace-space-caption__pull-request"
                      data-testid={`workspace-space-pr-chip-${space.id}`}
                      href={pullRequest.ref.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={pullRequestLabel}
                      onPointerDown={stopPropagation}
                      onClick={stopPropagation}
                    >
                      {`PR #${pullRequest.number}`}
                    </a>
                  </Tooltip>
                ) : null}
              </div>
              <span
                className="workspace-space-caption__actions"
                data-open={isExplorerOpen || undefined}
                onPointerDown={stopPropagation}
              >
                <IconButton
                  size="xs"
                  label={t('spaceActions.openExplorer')}
                  title={filesHint}
                  aria-pressed={isExplorerOpen}
                  data-testid={`workspace-space-files-${space.id}`}
                  onClick={event => {
                    event.stopPropagation()
                    onToggleExplorer(space.id)
                  }}
                >
                  <FolderIcon />
                </IconButton>
                <IconButton
                  size="xs"
                  label={t('spaceCollapse.collapseAndArrange')}
                  data-testid={`workspace-space-collapse-arrange-${space.id}`}
                  onClick={event => {
                    event.stopPropagation()
                    collapseAndArrange(space.id)
                  }}
                >
                  <FoldIcon />
                </IconButton>
                <IconButton
                  size="xs"
                  label={t('spaceActions.openSpaceActions', { name: space.name })}
                  title={t('spaceActions.title')}
                  data-testid={`workspace-space-menu-${space.id}`}
                  onClick={event => {
                    event.stopPropagation()
                    onOpenSpaceMenu(space.id, anchorBelow(event.currentTarget, 8))
                  }}
                >
                  <MoreIcon />
                </IconButton>
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
