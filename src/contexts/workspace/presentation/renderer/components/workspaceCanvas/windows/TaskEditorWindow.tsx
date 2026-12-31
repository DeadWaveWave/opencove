import React from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { TaskPriority } from '../../../types'
import { TASK_PRIORITY_OPTIONS } from '../constants'
import { normalizeTaskTagSelection } from '../helpers'
import type { TaskEditorState } from '../types'
import { getTaskPriorityLabel } from '@app/renderer/i18n/labels'
import { CoveSelect } from '@app/renderer/components/CoveSelect'
import { FileTextIcon } from '@app/renderer/components/ui/pixelIcons'
import { TaskPromptTemplatesMenu } from '@contexts/task/presentation/renderer/components/promptTemplates/TaskPromptTemplatesMenu'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import { Chip } from '@app/renderer/components/ui/Chip'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { TextAreaField, TextField } from '@app/renderer/components/ui/TextField'
import { WindowHeading } from '@app/renderer/components/WindowHeading'

interface TaskEditorWindowProps {
  taskEditor: TaskEditorState | null
  taskTagOptions: string[]
  update: (recipe: (current: TaskEditorState) => TaskEditorState) => void
  closeTaskEditor: () => void
  saveTaskEdits: () => void
}

export function TaskEditorWindow({
  taskEditor,
  taskTagOptions,
  update,
  closeTaskEditor,
  saveTaskEdits,
}: TaskEditorWindowProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const titleRef = React.useRef<HTMLInputElement | null>(null)
  const tagsLabelId = React.useId()
  const workspaceId = useAppState(state => state.activeWorkspaceId)
  const [promptTemplatesMenuAnchor, setPromptTemplatesMenuAnchor] = React.useState<{
    x: number
    y: number
  } | null>(null)
  const promptTemplatesTriggerRef = React.useRef<HTMLButtonElement | null>(null)
  const isPromptTemplatesMenuOpen = promptTemplatesMenuAnchor !== null

  React.useEffect(() => {
    setPromptTemplatesMenuAnchor(null)
  }, [taskEditor?.nodeId])

  if (!taskEditor) {
    return null
  }

  return (
    <Dialog
      open
      backdropClassName="cove-window-backdrop workspace-task-creator-backdrop"
      className="cove-window workspace-task-creator"
      data-testid="workspace-task-editor"
      aria-label={t('taskWindow.editTask')}
      initialFocusRef={titleRef}
      focusOutsideSelectors={['.task-prompt-template-menu']}
      onDismiss={closeTaskEditor}
    >
      <WindowHeading
        title={t('taskWindow.editTask')}
        icon={<FileTextIcon size={18} />}
        onClose={closeTaskEditor}
      />

      <TextField
        ref={titleRef}
        id="workspace-task-editor-title"
        data-testid="workspace-task-editor-title"
        label={t('taskWindow.taskName')}
        value={taskEditor.title}
        placeholder={t('taskWindow.enterTaskName')}
        onChange={event => {
          const nextValue = event.target.value
          update(current => ({
            ...current,
            title: nextValue,
            error: null,
          }))
        }}
      />

      <TextAreaField
        id="workspace-task-editor-requirement"
        data-testid="workspace-task-editor-requirement"
        label={t('taskWindow.taskRequirementPrompt')}
        labelAccessory={
          <IconButton
            ref={promptTemplatesTriggerRef}
            label={t('taskPromptTemplates.openMenu')}
            data-testid="workspace-task-editor-open-prompt-templates"
            onClick={event => {
              event.stopPropagation()

              if (isPromptTemplatesMenuOpen) {
                setPromptTemplatesMenuAnchor(null)
                return
              }

              const rect = event.currentTarget.getBoundingClientRect()
              setPromptTemplatesMenuAnchor({
                x: rect.right,
                y: rect.bottom,
              })
            }}
          >
            <FileTextIcon />
          </IconButton>
        }
        value={taskEditor.requirement}
        placeholder={t('taskWindow.requirementPlaceholder')}
        onChange={event => {
          const nextValue = event.target.value
          update(current => ({
            ...current,
            requirement: nextValue,
            error: null,
          }))
        }}
      />

      <TaskPromptTemplatesMenu
        isOpen={isPromptTemplatesMenuOpen}
        anchor={promptTemplatesMenuAnchor}
        workspaceId={workspaceId}
        closeMenu={() => {
          setPromptTemplatesMenuAnchor(null)
        }}
        triggerRef={promptTemplatesTriggerRef}
        currentRequirement={taskEditor.requirement}
        isWithinDialog
        onChangeRequirement={nextRequirement => {
          update(current => ({
            ...current,
            requirement: nextRequirement,
            error: null,
          }))
        }}
        testIdPrefix="task-editor"
      />

      <div className="workspace-task-creator__field-grid">
        <div className="workspace-task-creator__field-row">
          <label htmlFor="workspace-task-editor-priority">{t('taskWindow.priority')}</label>
          <CoveSelect
            id="workspace-task-editor-priority"
            testId="workspace-task-editor-priority"
            value={taskEditor.priority}
            options={TASK_PRIORITY_OPTIONS.map(option => ({
              value: option.value,
              label: getTaskPriorityLabel(t, option.value),
            }))}
            onChange={nextValue => {
              const nextPriority = nextValue as TaskPriority
              update(current => ({
                ...current,
                priority: nextPriority,
              }))
            }}
          />
        </div>

        <div className="workspace-task-creator__field-row">
          <label id={tagsLabelId}>{t('taskWindow.tagsPreset')}</label>
          <div
            className="workspace-task-creator__tag-options"
            data-testid="workspace-task-editor-tag-options"
            role="group"
            aria-labelledby={tagsLabelId}
          >
            {taskTagOptions.length > 0 ? (
              taskTagOptions.map(tag => (
                <Chip
                  key={tag}
                  data-testid={`workspace-task-editor-tag-option-${tag}`}
                  selected={taskEditor.selectedTags.includes(tag)}
                  onSelectedChange={selected => {
                    update(current => {
                      const nextSelected = selected
                        ? [...current.selectedTags, tag]
                        : current.selectedTags.filter(item => item !== tag)

                      return {
                        ...current,
                        selectedTags: normalizeTaskTagSelection(nextSelected, taskTagOptions),
                      }
                    })
                  }}
                >
                  {tag}
                </Chip>
              ))
            ) : (
              <span className="workspace-task-creator__hint">
                {t('taskWindow.noTaskTagsConfigured')}
              </span>
            )}
          </div>
        </div>
      </div>

      {taskEditor.error ? (
        <p className="cove-window__error workspace-task-creator__error">{taskEditor.error}</p>
      ) : null}

      <div className="cove-window__actions workspace-task-creator__actions">
        <button
          type="button"
          className="cove-window__action cove-window__action--ghost workspace-task-creator__action workspace-task-creator__action--ghost"
          data-testid="workspace-task-edit-cancel"
          onClick={() => {
            closeTaskEditor()
          }}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="cove-window__action cove-window__action--primary workspace-task-creator__action workspace-task-creator__action--primary"
          data-testid="workspace-task-edit-submit"
          onClick={() => {
            saveTaskEdits()
          }}
        >
          {t('common.save')}
        </button>
      </div>
    </Dialog>
  )
}
