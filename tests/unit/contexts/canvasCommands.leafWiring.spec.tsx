import React from 'react'
import { act, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import {
  useCanvasUiCommands,
  useCanvasWorktreeOperationCommands,
} from '../../../src/contexts/workspace/presentation/renderer/store/canvasStoreContext'
import { CanvasStoreTestProvider } from '../../support/canvasStoreTestHarness'
import {
  CanvasCommandsProvider,
  createCanvasCommandsStub,
} from '../../support/canvasCommandsHarness'

// S9 of #647, PR 5: each leaf calls the command of its family that its control is for. The window
// components and the menus are recorders here, so the spec reads what the leaf hands them, and
// calls it. A pair of same-typed commands bound the wrong way round (mount picker confirm and
// cancel, role editor and delete, the two drop-warning buttons) type-checks and shows nowhere else.

type Props = Record<string, (...args: unknown[]) => unknown>
const seen = vi.hoisted(() => ({
  menu: {} as Record<string, unknown>,
  spaceMenu: {} as Record<string, unknown>,
  roleCreator: {} as Record<string, unknown>,
  taskEditor: {} as Record<string, unknown>,
  picker: {} as Record<string, unknown>,
  nodeDelete: {} as Record<string, unknown>,
  mismatch: {} as Record<string, unknown>,
  worktree: {} as Record<string, unknown>,
}))
const record = (key: keyof typeof seen) => (props: Record<string, unknown>) => {
  seen[key] = props
  return null
}

vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceContextMenu',
  () => ({ WorkspaceContextMenu: (props: Record<string, unknown>) => record('menu')(props) }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceSpaceActionMenu',
  () => ({
    WorkspaceSpaceActionMenu: (props: Record<string, unknown>) => record('spaceMenu')(props),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/RoleCreatorWindow',
  () => ({ RoleCreatorWindow: (props: Record<string, unknown>) => record('roleCreator')(props) }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/TaskEditorWindow',
  () => ({ TaskEditorWindow: (props: Record<string, unknown>) => record('taskEditor')(props) }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceTargetMountPickerWindow',
  () => ({
    SpaceTargetMountPickerWindow: (props: Record<string, unknown>) => record('picker')(props),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/NodeDeleteConfirmationWindow',
  () => ({
    NodeDeleteConfirmationWindow: (props: Record<string, unknown>) => record('nodeDelete')(props),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceWorktreeMismatchDropWarningWindow',
  () => ({
    SpaceWorktreeMismatchDropWarningWindow: (props: Record<string, unknown>) =>
      record('mismatch')(props),
  }),
)
vi.mock(
  '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/SpaceWorktreeWindow',
  () => ({ SpaceWorktreeWindow: (props: Record<string, unknown>) => record('worktree')(props) }),
)

import { WorkspaceCanvasMenus } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasMenus'
import { WorkspaceCanvasWindows } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceCanvasWindows'

const call = (props: Record<string, unknown>, name: string, ...args: unknown[]) =>
  (props as Props)[name](...args)

let ui: ReturnType<typeof useCanvasUiCommands>
function UiProbe(): null {
  ui = useCanvasUiCommands()
  return null
}

const space = {
  id: 's1',
  name: 's1',
  directoryPath: '/tmp',
  targetMountId: null,
  labelColor: null,
  nodeIds: [],
  rect: null,
}

describe('the menus leaf calls the command of each control', () => {
  const mount = () => {
    const commands = createCanvasCommandsStub()
    render(
      <CanvasStoreTestProvider>
        <UiProbe />
        <CanvasCommandsProvider commands={commands}>
          <WorkspaceCanvasMenus
            nodes={[]}
            spaces={[space as never]}
            workspaceId="w"
            workspacePath="/tmp/w"
            agentSettings={DEFAULT_AGENT_SETTINGS}
          />
        </CanvasCommandsProvider>
      </CanvasStoreTestProvider>,
    )
    act(() => ui.openSpaceActionMenu({ spaceId: 's1', x: 1, y: 2 }))
    return commands
  }

  // [prop of the context menu, family, command]
  const MENU: Array<
    [string, 'create' | 'agents' | 'roles' | 'arrange' | 'spaces' | 'selection', string]
  > = [
    ['createTerminalNode', 'create', 'terminalFromMenu'],
    ['createNoteNodeFromContextMenu', 'create', 'noteFromMenu'],
    ['createWebsiteNodeFromContextMenu', 'create', 'websiteFromMenu'],
    ['createPluginNodeFromContextMenu', 'create', 'pluginFromMenu'],
    ['createTaskFromContextMenu', 'create', 'taskFromMenu'],
    ['runQuickCommand', 'create', 'runQuickCommand'],
    ['insertQuickPhrase', 'create', 'insertQuickPhrase'],
    ['openQuickMenuSettings', 'create', 'openQuickMenuSettings'],
    ['openRoleCreator', 'roles', 'openCreator'],
    ['runProjectRoleFromContextMenu', 'roles', 'runFromMenu'],
    ['openRoleEditor', 'roles', 'openEditor'],
    ['deleteProjectRole', 'roles', 'deleteRole'],
    ['createRoleFromTemplate', 'roles', 'createFromTemplate'],
    ['openAgentLauncher', 'agents', 'openLauncher'],
    ['openAgentLauncherForProvider', 'agents', 'openLauncherForProvider'],
    ['arrangeAll', 'arrange', 'all'],
    ['arrangeCanvas', 'arrange', 'canvas'],
    ['arrangeInSpace', 'arrange', 'inSpace'],
    ['onChangeArrangePreserveWindowSizes', 'arrange', 'setPreserveSizes'],
    ['createSpaceFromSelectedNodes', 'spaces', 'createFromSelection'],
    ['createSpaceFromNodeDirectory', 'spaces', 'createFromDirectory'],
    ['createChildSpaceInParent', 'spaces', 'createChild'],
    ['createEmptySpaceAtPoint', 'spaces', 'createEmptyAtPoint'],
    ['clearNodeSelection', 'selection', 'clear'],
    ['convertSelectedNoteToTask', 'selection', 'convertSelectedNote'],
    ['setSelectedNodeLabelColorOverride', 'selection', 'setLabelColorOverride'],
  ]

  it.each(MENU)('%s calls %s.%s', (prop, family, command) => {
    const commands = mount()

    call(seen.menu, prop, 'x')

    const target = (
      commands as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>
    )[family][command]
    expect(target).toHaveBeenCalledTimes(1)
    // And no other command of the family was called instead.
    const others = Object.entries(
      (commands as unknown as Record<string, Record<string, ReturnType<typeof vi.fn>>>)[family],
    ).filter(([name]) => name !== command)
    expect(others.every(([, fn]) => fn.mock.calls.length === 0)).toBe(true)
  })

  // [prop of the Space action menu, family, command, expected arguments]
  it('the Space action menu calls the Space commands for the Space it is open on', () => {
    const commands = mount()

    call(seen.spaceMenu, 'setSpaceLabelColor', 's1', 'red')
    call(seen.spaceMenu, 'onCreateWorktree', { x: 3, y: 4 })
    call(seen.spaceMenu, 'onArchive', { x: 5, y: 6 })
    call(seen.spaceMenu, 'onCopyPath')
    call(seen.spaceMenu, 'onOpenPath', 'vscode')
    call(seen.spaceMenu, 'onArrange', 's1')

    expect(commands.spaces.setLabelColor).toHaveBeenCalledWith('s1', 'red')
    expect(commands.worktrees.openCreate).toHaveBeenCalledWith('s1', { x: 3, y: 4 })
    expect(commands.worktrees.openArchive).toHaveBeenCalledWith('s1', { x: 5, y: 6 })
    expect(commands.spaces.copyPath).toHaveBeenCalledWith('s1')
    expect(commands.spaces.openPath).toHaveBeenCalledWith('s1', 'vscode')
    expect(commands.arrange.inSpace).toHaveBeenCalledWith('s1', expect.anything())
    expect(commands.worktrees.openArchive).toHaveBeenCalledTimes(1)
    expect(commands.worktrees.openCreate).toHaveBeenCalledTimes(1)
  })
})

// The worktree operations are the session's (#821 item 4): the windows leaf shows what that store
// holds, so the test opens one there, as the canvas does. Its id is the store's.
function OpenOperation(): null {
  const operations = useCanvasWorktreeOperationCommands()
  React.useLayoutEffect(() => {
    operations.open('s1', 'archive', { x: 0, y: 0 })
  }, [operations])
  return null
}

describe('the windows leaf calls the command of each window', () => {
  const mount = () => {
    const commands = createCanvasCommandsStub()
    render(
      <CanvasStoreTestProvider>
        <CanvasCommandsProvider commands={commands}>
          <OpenOperation />
          <WorkspaceCanvasWindows
            taskTagOptions={[]}
            spaces={[space as never]}
            nodes={[]}
            workspacePath="/tmp/w"
            worktreesRoot=""
            agentSettings={DEFAULT_AGENT_SETTINGS}
          />
        </CanvasCommandsProvider>
      </CanvasStoreTestProvider>,
    )
    return commands
  }

  it('binds the role creator, the task editor and the delete confirmation', () => {
    const commands = mount()

    call(seen.roleCreator, 'closeRoleCreator')
    call(seen.roleCreator, 'createRole')
    call(seen.taskEditor, 'closeTaskEditor')
    call(seen.taskEditor, 'generateTaskEditorTitle')
    call(seen.taskEditor, 'saveTaskEdits')
    call(seen.nodeDelete, 'confirmNodeDelete')

    expect(commands.roles.closeCreator).toHaveBeenCalledTimes(1)
    expect(commands.roles.create).toHaveBeenCalledTimes(1)
    expect(commands.tasks.closeEditor).toHaveBeenCalledTimes(1)
    expect(commands.tasks.generateEditorTitle).toHaveBeenCalledTimes(1)
    expect(commands.tasks.saveEdits).toHaveBeenCalledTimes(1)
    expect(commands.tasks.confirmDelete).toHaveBeenCalledTimes(1)
  })

  it('binds the mount picker: cancel to cancel, confirm to confirm', () => {
    const commands = mount()

    call(seen.picker, 'onCancel')
    expect(commands.spaces.cancelMountPicker).toHaveBeenCalledTimes(1)
    expect(commands.spaces.confirmMountPicker).not.toHaveBeenCalled()

    call(seen.picker, 'onConfirm')
    expect(commands.spaces.confirmMountPicker).toHaveBeenCalledTimes(1)
    expect(commands.spaces.cancelMountPicker).toHaveBeenCalledTimes(1)
  })

  it('binds the worktree mismatch warning: cancel to cancel, continue to continue', () => {
    const commands = mount()

    call(seen.mismatch, 'onCancel')
    expect(commands.drops.cancelWorktreeMismatch).toHaveBeenCalledTimes(1)
    expect(commands.drops.continueWorktreeMismatch).not.toHaveBeenCalled()

    call(seen.mismatch, 'onContinue')
    expect(commands.drops.continueWorktreeMismatch).toHaveBeenCalledTimes(1)
    expect(commands.drops.cancelWorktreeMismatch).toHaveBeenCalledTimes(1)
  })

  it('binds the worktree window to the worktree commands of its operation', () => {
    const commands = mount()

    call(seen.worktree, 'onClose')
    call(seen.worktree, 'onOperationPhaseChange', 'running')
    call(seen.worktree, 'onUpdateSpaceDirectory', 's1', '/tmp/x', { archiveSpace: true })
    call(seen.worktree, 'getBlockingNodes', 's1')
    call(seen.worktree, 'closeNodesById', ['n'])

    expect(commands.worktrees.close).toHaveBeenCalledWith('space-worktree-0')
    expect(commands.worktrees.setPhase).toHaveBeenCalledWith('space-worktree-0', 'running')
    expect(commands.worktrees.close).toHaveBeenCalledTimes(1)
    expect(commands.worktrees.setPhase).toHaveBeenCalledTimes(1)
    expect(commands.worktrees.updateDirectory).toHaveBeenCalledWith('s1', '/tmp/x', {
      archiveSpace: true,
    })
    expect(commands.worktrees.getBlockingNodes).toHaveBeenCalledWith('s1')
    expect(commands.worktrees.closeNodes).toHaveBeenCalledWith(['n'])
  })
})
