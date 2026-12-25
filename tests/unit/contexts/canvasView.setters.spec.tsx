import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  WorkspaceSpaceBranchRenameDialog,
  type BranchRenameState,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceBranchRenameDialog'
import { WorkspaceContextSubmenus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceContextSubmenus'

vi.mock('../../../src/app/renderer/i18n', () => {
  const t = (key: string) => key
  return { useTranslation: () => ({ t }) }
})

// S9 of #647: a view component hands its own named callbacks to the submenus and the dialog it
// renders, never its state setter. Each case drives the child and expects the callback.

describe('the context menu submenus', () => {
  function renderSubmenus(closeSubmenu: () => void) {
    const noop = () => undefined
    const props = {
      contextMenu: { kind: 'pane', x: 10, y: 10 },
      openSubmenu: 'arrangeBy',
      submenuRef: React.createRef<HTMLDivElement>(),
      sharedSubmenuStyle: { top: 0, left: 0, maxHeight: 300 },
      contextHitSpace: null,
      canArrangeAll: true,
      canArrangeCanvas: true,
      canArrangeHitSpace: false,
      arrangeScope: 'all',
      arrangeOrder: 'position',
      arrangeSpaceFit: 'tight',
      arrangePreserveWindowSizes: false,
      handleArrangeScopeSelect: noop,
      handleArrangeOrderSelect: noop,
      handleArrangeSpaceFitSelect: noop,
      handleArrangePreserveWindowSizesSelect: noop,
      sortedInstalledProviders: [],
      enabledQuickCommands: [],
      enabledQuickPhrases: [],
      projectRoles: [],
      openRoleCreator: noop,
      keepAgentProviderSubmenuOpen: noop,
      keepQuickCommandsSubmenuOpen: noop,
      keepQuickPhrasesSubmenuOpen: noop,
      keepProjectRolesSubmenuOpen: noop,
      keepLabelColorSubmenuOpen: noop,
      scheduleSubmenuClose: noop,
      openAgentLauncherForProvider: noop,
      runQuickCommand: async () => undefined,
      insertQuickPhrase: noop,
      openQuickMenuSettings: noop,
      closeContextMenu: noop,
      closeSubmenu,
      runProjectRoleFromContextMenu: noop,
      openRoleEditor: noop,
      deleteProjectRole: noop,
      createRoleFromTemplate: noop,
      setSelectedNodeLabelColorOverride: noop,
    }
    return render(<WorkspaceContextSubmenus {...(props as never)} />)
  }

  it('close the open submenu through the named callback when the user steps back', () => {
    const closeSubmenu = vi.fn()
    renderSubmenus(closeSubmenu)

    fireEvent.keyDown(screen.getByTestId('workspace-context-arrange-scope-all'), {
      key: 'ArrowLeft',
    })

    expect(closeSubmenu).toHaveBeenCalledTimes(1)
  })
})

describe('the Space branch rename dialog', () => {
  const branchRename: BranchRenameState = {
    spaceId: 'space-1',
    spaceName: 'Space 1',
    worktreePath: '/tmp/repo',
    targetMountId: null,
    currentName: 'main',
    nextName: 'main',
    isSubmitting: false,
    error: null,
    anchor: { x: 20, y: 20 },
  }

  it('reports the typed branch name through its named callback', () => {
    const onBranchNameChange = vi.fn()
    const submitBranchRename = vi.fn(async () => undefined)
    render(
      <WorkspaceSpaceBranchRenameDialog
        {...({
          branchRename,
          branchRenameInputRef: React.createRef<HTMLInputElement>(),
          onBranchNameChange,
          closeBranchRename: vi.fn(),
          submitBranchRename,
        } as never)}
      />,
    )

    fireEvent.change(screen.getByTestId('workspace-space-branch-rename-input'), {
      target: { value: 'feature/x' },
    })

    expect(onBranchNameChange).toHaveBeenCalledExactlyOnceWith('feature/x')

    // Enter that ends an input method's composition keeps its text; the next one submits.
    const input = screen.getByTestId('workspace-space-branch-rename-input')
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(submitBranchRename).not.toHaveBeenCalled()
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(submitBranchRename).toHaveBeenCalledTimes(1)
  })
})
