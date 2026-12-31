import React from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { CloseIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { SettingsGroup } from './SettingsGroup'

export function TaskConfigurationSection(props: {
  tags: string[]
  addTaskTagInput: string
  onChangeAddTaskTagInput: (value: string) => void
  onAddTag: () => void
  onRemoveTag: (tag: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const { tags, addTaskTagInput, onChangeAddTaskTagInput, onAddTag, onRemoveTag } = props

  return (
    <SettingsGroup
      id="settings-section-task-tags"
      title={t('settingsPanel.groups.tasksShortcuts.taskTags')}
      description={t('settingsPanel.tasks.tagsHelp')}
    >
      <div
        className="settings-list-container settings-task-tags"
        data-testid="settings-task-tag-list"
      >
        {tags.map(tag => (
          <div className="settings-list-item" key={tag}>
            <span className="settings-panel__value">{tag}</span>
            <button
              type="button"
              className="settings-task-tags__remove"
              data-testid={`settings-task-tag-remove-${tag}`}
              aria-label={`${t('common.remove')}: ${tag}`}
              title={`${t('common.remove')}: ${tag}`}
              disabled={tags.length <= 1}
              onClick={() => onRemoveTag(tag)}
            >
              <CloseIcon size={12} />
            </button>
          </div>
        ))}
      </div>

      <div className="settings-panel__input-row settings-task-tags__input">
        <input
          type="text"
          data-testid="settings-task-tag-add-input"
          aria-label={t('settingsPanel.tasks.addTagPlaceholder')}
          className="cove-field"
          value={addTaskTagInput}
          placeholder={t('settingsPanel.tasks.addTagPlaceholder')}
          onChange={event => onChangeAddTaskTagInput(event.target.value)}
          onKeyDown={event => event.key === 'Enter' && onAddTag()}
        />
        <Button
          data-testid="settings-task-tag-add-button"
          disabled={addTaskTagInput.trim().length === 0}
          onClick={() => onAddTag()}
        >
          {t('common.add')}
        </Button>
      </div>
    </SettingsGroup>
  )
}
