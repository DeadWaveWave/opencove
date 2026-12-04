import React from 'react'
import { useTranslation } from '@app/renderer/i18n'
import {
  AGENT_PROVIDER_LABEL,
  resolveTaskTitleModel,
  resolveTaskTitleProvider,
} from '@contexts/settings/domain/agentSettings'
import {
  useCanvasDocumentCommands,
  useCanvasUi,
  useCanvasWorktreeOperations,
  useCanvasUiCommands,
  useCanvasWorkspaceId,
} from '../../../store/canvasStoreContext'
import type { CanvasUiState } from '../../../store/canvasStore.ui'
import type { WorktreeOperationsState } from '../../../store/canvasSession.worktreeOperations'
import type { WorkspaceCanvasViewProps } from '../WorkspaceCanvasView.types'
import { useCanvasCommands } from '../canvasCommands.context'
import { NodeDeleteConfirmationWindow } from '../windows/NodeDeleteConfirmationWindow'
import { SpaceWorktreeMismatchDropWarningWindow } from '../windows/SpaceWorktreeMismatchDropWarningWindow'
import { SpaceTargetMountPickerWindow } from '../windows/SpaceTargetMountPickerWindow'
import { SpaceWorktreeWindow } from '../windows/SpaceWorktreeWindow'
import { RoleCreatorWindow } from '../windows/RoleCreatorWindow'
import { TaskEditorWindow } from '../windows/TaskEditorWindow'

const selectRoleCreator = (ui: CanvasUiState) => ui.roleCreator
const selectTaskEditor = (ui: CanvasUiState) => ui.taskEditor
const selectSpaceTargetMountPicker = (ui: CanvasUiState) => ui.spaceTargetMountPicker
const selectNodeDeleteConfirmation = (ui: CanvasUiState) => ui.nodeDeleteConfirmation
const selectWorktreeMismatchDrop = (ui: CanvasUiState) => ui.worktreeMismatchDrop
const selectOperations = (state: WorktreeOperationsState) => state.operations

export function WorkspaceCanvasWindows({
  taskTagOptions,
  spaces,
  nodes,
  workspacePath,
  worktreesRoot,
  agentSettings,
}: Pick<
  WorkspaceCanvasViewProps,
  'taskTagOptions' | 'spaces' | 'nodes' | 'workspacePath' | 'worktreesRoot' | 'agentSettings'
>): React.JSX.Element {
  const { t } = useTranslation()
  const taskTitleProviderLabel = AGENT_PROVIDER_LABEL[resolveTaskTitleProvider(agentSettings)]
  const taskTitleModelLabel = resolveTaskTitleModel(agentSettings) ?? t('common.defaultModel')
  const ui = useCanvasUiCommands()
  const workspaceId = useCanvasWorkspaceId()
  const { roles, tasks, spaces: spaceCommands, worktrees, drops, shell } = useCanvasCommands()
  // The archive flow completes after several awaits. The command is bound to the workspace of
  // this render, so its record lands in the workspace the flow started in (S9 of #647).
  const { appendSpaceArchiveRecord } = useCanvasDocumentCommands()
  const roleCreator = useCanvasUi(selectRoleCreator)
  const taskEditor = useCanvasUi(selectTaskEditor)
  const spaceTargetMountPicker = useCanvasUi(selectSpaceTargetMountPicker)
  const nodeDeleteConfirmation = useCanvasUi(selectNodeDeleteConfirmation)
  const worktreeMismatchDrop = useCanvasUi(selectWorktreeMismatchDrop)
  const spaceWorktreeOperations = useCanvasWorktreeOperations(selectOperations)

  return (
    <>
      <RoleCreatorWindow
        roleCreator={roleCreator}
        update={recipe => ui.updateDialog('roleCreator', recipe)}
        closeRoleCreator={roles.closeCreator}
        createRole={roles.create}
      />

      <TaskEditorWindow
        taskEditor={taskEditor}
        taskTitleProviderLabel={taskTitleProviderLabel}
        taskTitleModelLabel={taskTitleModelLabel}
        taskTagOptions={taskTagOptions}
        update={recipe => ui.updateDialog('taskEditor', recipe)}
        closeTaskEditor={tasks.closeEditor}
        generateTaskEditorTitle={tasks.generateEditorTitle}
        saveTaskEdits={tasks.saveEdits}
      />

      <SpaceTargetMountPickerWindow
        picker={spaceTargetMountPicker}
        updatePicker={recipe => ui.updateDialog('spaceTargetMountPicker', recipe)}
        onCancel={spaceCommands.cancelMountPicker}
        onConfirm={spaceCommands.confirmMountPicker}
      />

      <NodeDeleteConfirmationWindow
        nodeDeleteConfirmation={nodeDeleteConfirmation}
        close={() => ui.closeDialog('nodeDeleteConfirmation')}
        confirmNodeDelete={tasks.confirmDelete}
      />

      <SpaceWorktreeMismatchDropWarningWindow
        warning={worktreeMismatchDrop?.warning ?? null}
        onCancel={drops.cancelWorktreeMismatch}
        onContinue={drops.continueWorktreeMismatch}
      />

      {spaceWorktreeOperations.map(operation => (
        <SpaceWorktreeWindow
          key={operation.id}
          spaceId={operation.spaceId}
          workspaceId={workspaceId}
          initialViewMode={operation.initialViewMode}
          anchor={operation.anchor}
          operationPhase={operation.phase}
          spaces={spaces}
          nodes={nodes}
          workspacePath={workspacePath}
          worktreesRoot={worktreesRoot}
          agentSettings={agentSettings}
          onClose={() => {
            worktrees.close(operation.id)
          }}
          onOperationPhaseChange={phase => {
            worktrees.setPhase(operation.id, phase)
          }}
          onShowMessage={shell.showMessage}
          onAppendSpaceArchiveRecord={appendSpaceArchiveRecord}
          onUpdateSpaceDirectory={(spaceId, directoryPath, options) => {
            worktrees.updateDirectory(spaceId, directoryPath, options)
          }}
          getBlockingNodes={spaceId => worktrees.getBlockingNodes(spaceId)}
          closeNodesById={nodeIds => worktrees.closeNodes(nodeIds)}
        />
      ))}
    </>
  )
}
