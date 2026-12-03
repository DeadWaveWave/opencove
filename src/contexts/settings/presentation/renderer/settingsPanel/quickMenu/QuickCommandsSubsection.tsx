import React, { useCallback, useMemo, useState } from 'react'
import { TextAreaField, TextField } from '@app/renderer/components/ui/TextField'
import { GlobeIcon, PinIcon, TerminalIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { QuickCommand } from '@contexts/settings/domain/agentSettings'
import { CoveSelect } from '@app/renderer/components/CoveSelect'
import { SettingsModule } from '../SettingsGroup'
import { moveItem } from './moveItem'
import {
  SettingsEditableList,
  SettingsEditorDialog,
  SettingsEditorToggleField,
  type SettingsEditableListRow,
} from '../SettingsEditableList'

type QuickCommandDraft = {
  id: string
  title: string
  kind: 'terminal' | 'url'
  command: string
  url: string
  enabled: boolean
  pinned: boolean
}

function toQuickCommandDraft(command: QuickCommand): QuickCommandDraft {
  return command.kind === 'terminal'
    ? {
        id: command.id,
        title: command.title,
        kind: 'terminal',
        command: command.command,
        url: '',
        enabled: command.enabled,
        pinned: command.pinned,
      }
    : {
        id: command.id,
        title: command.title,
        kind: 'url',
        command: '',
        url: command.url,
        enabled: command.enabled,
        pinned: command.pinned,
      }
}

function fromQuickCommandDraft(draft: QuickCommandDraft): QuickCommand | null {
  const title = draft.title.trim()
  if (title.length === 0) {
    return null
  }

  if (draft.kind === 'terminal') {
    const command = draft.command.trim()
    if (command.length === 0) {
      return null
    }

    return {
      id: draft.id,
      title,
      kind: 'terminal',
      command,
      enabled: draft.enabled,
      pinned: draft.pinned,
    }
  }

  const url = draft.url.trim()
  if (url.length === 0) {
    return null
  }

  return {
    id: draft.id,
    title,
    kind: 'url',
    url,
    enabled: draft.enabled,
    pinned: draft.pinned,
  }
}

export function QuickCommandsSubsection({
  quickCommands,
  onChangeQuickCommands,
}: {
  quickCommands: QuickCommand[]
  onChangeQuickCommands: (commands: QuickCommand[]) => void
}): React.JSX.Element {
  const { t } = useTranslation()

  const [commandEditor, setCommandEditor] = useState<{
    mode: 'create' | 'edit'
    draft: QuickCommandDraft
    hasError: boolean
  } | null>(null)

  const openNewCommandEditor = useCallback(() => {
    setCommandEditor({
      mode: 'create',
      draft: {
        id: crypto.randomUUID(),
        title: '',
        kind: 'terminal',
        command: '',
        url: '',
        enabled: true,
        pinned: false,
      },
      hasError: false,
    })
  }, [])

  const openEditCommandEditor = useCallback((command: QuickCommand) => {
    setCommandEditor({
      mode: 'edit',
      draft: toQuickCommandDraft(command),
      hasError: false,
    })
  }, [])

  const closeCommandEditor = useCallback(() => {
    setCommandEditor(null)
  }, [])

  const saveCommand = useCallback(() => {
    if (!commandEditor) {
      return
    }

    const resolved = fromQuickCommandDraft(commandEditor.draft)
    if (!resolved) {
      setCommandEditor(previous => (previous ? { ...previous, hasError: true } : null))
      return
    }

    const next =
      commandEditor.mode === 'create'
        ? [...quickCommands, resolved]
        : quickCommands.map(existing => (existing.id === resolved.id ? resolved : existing))

    onChangeQuickCommands(next)
    closeCommandEditor()
  }, [closeCommandEditor, commandEditor, onChangeQuickCommands, quickCommands])

  const commandKindOptions = useMemo(
    () => [
      { value: 'terminal', label: t('settingsPanel.quickMenu.commands.kind.terminal') },
      { value: 'url', label: t('settingsPanel.quickMenu.commands.kind.url') },
    ],
    [t],
  )

  const enabledToggleId = commandEditor?.draft.id
    ? `settings-quick-command-enabled-${commandEditor.draft.id}`
    : 'settings-quick-command-enabled'
  const pinnedToggleId = commandEditor?.draft.id
    ? `settings-quick-command-pinned-${commandEditor.draft.id}`
    : 'settings-quick-command-pinned'

  const rows: SettingsEditableListRow[] = quickCommands.map(command => ({
    id: command.id,
    icon:
      command.kind === 'terminal' ? (
        <TerminalIcon className="workspace-context-menu__icon" />
      ) : (
        <GlobeIcon className="workspace-context-menu__icon" />
      ),
    title: command.title,
    subtitle:
      command.kind === 'terminal'
        ? t('settingsPanel.quickMenu.commands.kind.terminal')
        : t('settingsPanel.quickMenu.commands.kind.url'),
    toggles: [
      {
        key: 'enabled',
        hint: t('settingsPanel.quickMenu.commands.enabled'),
        label: `${command.title} ${t('settingsPanel.quickMenu.commands.enabled')}`,
        checked: command.enabled,
        onChange: checked =>
          onChangeQuickCommands(
            quickCommands.map(existing =>
              existing.id === command.id ? { ...existing, enabled: checked } : existing,
            ),
          ),
      },
      {
        key: 'pinned',
        icon: <PinIcon className="settings-quick-menu__toggle-icon" />,
        hint: t('settingsPanel.quickMenu.commands.pinned'),
        label: `${command.title} ${t('settingsPanel.quickMenu.commands.pinned')}`,
        checked: command.pinned,
        onChange: checked =>
          onChangeQuickCommands(
            quickCommands.map(existing =>
              existing.id === command.id ? { ...existing, pinned: checked } : existing,
            ),
          ),
      },
    ],
  }))

  const updateDraft = (changes: Partial<QuickCommandDraft>) => {
    setCommandEditor(previous =>
      previous ? { ...previous, draft: { ...previous.draft, ...changes }, hasError: false } : null,
    )
  }

  return (
    <SettingsModule
      id="settings-section-quick-commands"
      title={t('settingsPanel.quickMenu.commands.title')}
      description={t('settingsPanel.quickMenu.commands.help')}
    >
      <SettingsEditableList
        prefix="settings-quick-command"
        listTestId="settings-quick-commands-list"
        rows={rows}
        addLabel={t('settingsPanel.quickMenu.commands.add')}
        onAdd={openNewCommandEditor}
        onEdit={id => {
          const command = quickCommands.find(existing => existing.id === id)
          if (command) {
            openEditCommandEditor(command)
          }
        }}
        onRemove={id => onChangeQuickCommands(quickCommands.filter(existing => existing.id !== id))}
        onMove={(from, to) => onChangeQuickCommands(moveItem(quickCommands, from, to))}
      />

      {commandEditor ? (
        <SettingsEditorDialog
          prefix="settings-quick-command"
          title={
            commandEditor.mode === 'create'
              ? t('settingsPanel.quickMenu.commands.createTitle')
              : t('settingsPanel.quickMenu.commands.editTitle')
          }
          help={t('settingsPanel.quickMenu.commands.editorHelp')}
          error={commandEditor.hasError ? t('settingsPanel.quickMenu.invalidForm') : null}
          onDismiss={closeCommandEditor}
          onSave={saveCommand}
        >
          <TextField
            label={t('settingsPanel.quickMenu.commands.titleLabel')}
            id="settings-quick-command-title"
            value={commandEditor.draft.title}
            placeholder={t('settingsPanel.quickMenu.commands.titlePlaceholder')}
            onChange={event => updateDraft({ title: event.target.value })}
          />

          <div className="cove-window__field-row">
            <label htmlFor="settings-quick-command-kind">
              {t('settingsPanel.quickMenu.commands.kindLabel')}
            </label>
            <CoveSelect
              id="settings-quick-command-kind"
              testId="settings-quick-command-kind"
              value={commandEditor.draft.kind}
              options={commandKindOptions}
              onChange={nextValue =>
                updateDraft({ kind: nextValue === 'url' ? 'url' : 'terminal' })
              }
            />
          </div>

          {commandEditor.draft.kind === 'terminal' ? (
            <TextAreaField
              label={t('settingsPanel.quickMenu.commands.commandLabel')}
              id="settings-quick-command-command"
              value={commandEditor.draft.command}
              placeholder={t('settingsPanel.quickMenu.commands.commandPlaceholder')}
              onChange={event => updateDraft({ command: event.target.value })}
            />
          ) : (
            <TextField
              label={t('settingsPanel.quickMenu.commands.urlLabel')}
              id="settings-quick-command-url"
              value={commandEditor.draft.url}
              placeholder={t('settingsPanel.quickMenu.commands.urlPlaceholder')}
              onChange={event => updateDraft({ url: event.target.value })}
            />
          )}

          <SettingsEditorToggleField
            id={enabledToggleId}
            label={t('settingsPanel.quickMenu.commands.enabled')}
            hint={t('settingsPanel.quickMenu.commands.enabledHelp')}
            checked={commandEditor.draft.enabled}
            onChange={enabled => updateDraft({ enabled })}
          />

          <SettingsEditorToggleField
            id={pinnedToggleId}
            label={t('settingsPanel.quickMenu.commands.pinned')}
            hint={t('settingsPanel.quickMenu.commands.pinnedHelp')}
            checked={commandEditor.draft.pinned}
            onChange={pinned => updateDraft({ pinned })}
          />
        </SettingsEditorDialog>
      ) : null}
    </SettingsModule>
  )
}
