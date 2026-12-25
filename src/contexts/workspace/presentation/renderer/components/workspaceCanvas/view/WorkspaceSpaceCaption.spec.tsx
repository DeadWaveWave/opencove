import { useMemo } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitHubPullRequestSummary, GitWorktreeInfo } from '@shared/contracts/dto'
import {
  WorkspaceCollapseContext,
  useWorkspaceCollapse,
  type WorkspaceCollapseValue,
} from '../collapse/WorkspaceCollapseContext'
import type { SpaceVisual } from '../types'
import { WorkspaceSpaceCaption, type WorkspaceSpaceCaptionProps } from './WorkspaceSpaceCaption'

vi.mock('@app/renderer/i18n', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))

const SPACE: SpaceVisual = {
  id: 'space',
  name: 'Payments',
  directoryPath: '/repo/payments',
  targetMountId: null,
  labelColor: 'blue',
  parentSpaceId: null,
  rect: { x: 0, y: 0, width: 400, height: 300 },
  hasExplicitRect: true,
  boundary: null,
  sortOrder: 0,
}
const WORKTREE: GitWorktreeInfo = { path: '/repo/payments', head: 'abc', branch: 'feat/payments' }

function props(): WorkspaceSpaceCaptionProps {
  return {
    space: SPACE,
    rect: SPACE.rect,
    headroom: null,
    isSelected: false,
    isExplorerOpen: false,
    isRenaming: false,
    renameDraft: '',
    branchBadge: { kind: 'worktree.branch', value: 'feat/payments' },
    worktree: WORKTREE,
    allowBranchRename: true,
    changedFileCount: null,
    pullRequest: null,
    onRenameDraftChange: vi.fn(),
    onCommitRename: vi.fn(),
    onCancelRename: vi.fn(),
    onStartRename: vi.fn(),
    onFocusSpace: vi.fn(),
    onDragPointerDown: vi.fn(),
    onStartBranchRename: vi.fn(),
    onToggleExplorer: vi.fn(),
    onOpenSpaceMenu: vi.fn(),
  }
}

function Harness({
  value = {},
  lod = 'near',
  ...caption
}: Partial<WorkspaceSpaceCaptionProps> & {
  value?: Partial<WorkspaceCollapseValue>
  lod?: string
}) {
  const defaults = useWorkspaceCollapse()
  const contextValue = useMemo(() => ({ ...defaults, ...value }), [defaults, value])
  return (
    <WorkspaceCollapseContext.Provider value={contextValue}>
      <div className="workspace-canvas" data-cove-lod={lod}>
        <WorkspaceSpaceCaption {...props()} {...caption} />
      </div>
    </WorkspaceCollapseContext.Provider>
  )
}

describe('Space caption', () => {
  it('has a single action for compacting the actual windows, even when restore is available', () => {
    const value = {
      toggleNode: vi.fn(),
      collapseAndArrange: vi.fn(),
      undoArrange: vi.fn(),
      canUndoArrange: () => true,
    }
    render(<Harness value={value} />)
    fireEvent.click(screen.getByRole('button', { name: 'spaceCollapse.collapseAndArrange' }))
    expect(value.collapseAndArrange).toHaveBeenCalledWith('space')
    expect(value.toggleNode).not.toHaveBeenCalled()
    expect(value.undoArrange).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'spaceCollapse.undoArrange' })).toBeNull()
  })

  it('renames on a press of the name, and flies to the Space from far away', () => {
    const onStartRename = vi.fn()
    const onFocusSpace = vi.fn()
    const { rerender } = render(
      <Harness onStartRename={onStartRename} onFocusSpace={onFocusSpace} />,
    )
    fireEvent.click(screen.getByTestId('workspace-space-label-space'))
    expect(onStartRename).toHaveBeenCalledWith('space')
    expect(onFocusSpace).not.toHaveBeenCalled()

    rerender(<Harness lod="far" onStartRename={onStartRename} onFocusSpace={onFocusSpace} />)
    fireEvent.click(screen.getByTestId('workspace-space-label-space'))
    expect(onStartRename).toHaveBeenCalledTimes(1)
    expect(onFocusSpace).toHaveBeenCalledWith('space')
  })

  it('moves the Space from anywhere on the caption, and the end of a drag is not a press', () => {
    const onDragPointerDown = vi.fn()
    const onStartRename = vi.fn()
    render(<Harness onDragPointerDown={onDragPointerDown} onStartRename={onStartRename} />)
    const name = screen.getByTestId('workspace-space-label-space')
    fireEvent.pointerDown(name, { clientX: 10, clientY: 10 })
    expect(onDragPointerDown).toHaveBeenCalledWith(expect.anything(), 'space', { mode: 'move' })
    fireEvent.click(name, { clientX: 60, clientY: 10, detail: 1 })
    expect(onStartRename).not.toHaveBeenCalled()
  })

  it.each(['shiftKey', 'metaKey', 'ctrlKey'])('leaves a click with %s to the selection', key => {
    const onStartRename = vi.fn()
    const onStartBranchRename = vi.fn()
    render(<Harness onStartRename={onStartRename} onStartBranchRename={onStartBranchRename} />)
    fireEvent.click(screen.getByTestId('workspace-space-label-space'), { detail: 1, [key]: true })
    fireEvent.click(screen.getByTestId('workspace-space-worktree-branch-space'), {
      detail: 1,
      [key]: true,
    })
    expect(onStartRename).not.toHaveBeenCalled()
    expect(onStartBranchRename).not.toHaveBeenCalled()
  })

  it('keeps presses of its actions away from the drag', () => {
    const onDragPointerDown = vi.fn()
    const onOpenSpaceMenu = vi.fn()
    render(<Harness onDragPointerDown={onDragPointerDown} onOpenSpaceMenu={onOpenSpaceMenu} />)
    const menu = screen.getByTestId('workspace-space-menu-space')
    fireEvent.pointerDown(menu)
    fireEvent.click(menu)
    expect(onDragPointerDown).not.toHaveBeenCalled()
    expect(onOpenSpaceMenu).toHaveBeenCalledWith('space', expect.anything())
  })

  it('offers the branch for renaming only where that is allowed', () => {
    const { rerender } = render(<Harness />)
    expect(screen.getByTestId('workspace-space-worktree-branch-space').tagName).toBe('BUTTON')
    rerender(<Harness allowBranchRename={false} />)
    expect(screen.getByTestId('workspace-space-worktree-branch-space').tagName).toBe('SPAN')
  })

  it('links the pull request of the branch', () => {
    const pullRequest = {
      ref: { url: 'https://example.test/pull/7' },
      number: 7,
      title: 'Payments',
    } as GitHubPullRequestSummary
    render(<Harness pullRequest={pullRequest} />)
    const link = screen.getByTestId('workspace-space-pr-chip-space')
    expect(link.textContent).toBe('PR #7')
    expect(link.getAttribute('aria-label')).toBe('Payments (#7)')
  })

  it('edits the name in place: Enter keeps it, Escape drops it', () => {
    const onCommitRename = vi.fn()
    const onCancelRename = vi.fn()
    render(
      <Harness
        isRenaming
        renameDraft="Billing"
        onCommitRename={onCommitRename}
        onCancelRename={onCancelRename}
      />,
    )
    const input = screen.getByTestId('workspace-space-label-input-space')
    // While an input method composes, both keys are its own.
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true })
    expect(onCommitRename).not.toHaveBeenCalled()
    expect(onCancelRename).not.toHaveBeenCalled()

    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onCancelRename).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onCommitRename).toHaveBeenCalledWith('space')
  })
})
