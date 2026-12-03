import React from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { Toggle } from '@app/renderer/components/ui/Toggle'
import { Tooltip } from '@app/renderer/components/ui/Tooltip'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PlusIcon,
  PowerIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'

/** One switch in a row, for example Enabled; its test id is `<prefix>-<key>-<row id>`. */
export interface SettingsEditableListToggle {
  key: string
  icon?: React.ReactNode
  /** The tooltip of the switch. */
  hint: string
  /** The accessible name of the switch. */
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}

export interface SettingsEditableListRow {
  id: string
  icon: React.ReactNode
  title: string
  subtitle: string
  toggles: SettingsEditableListToggle[]
}

/**
 * The rows of a user-editable list in Settings: a toggle or two, move up and down, Edit, Remove
 * and an Add button. Test ids are `<prefix>-move-up-<id>`, `-move-down-`, `-edit-`, `-remove-`,
 * `-<toggle key>-<id>` and `<prefix>-add`.
 */
export function SettingsEditableList({
  prefix,
  listTestId,
  rows,
  addLabel,
  onAdd,
  onEdit,
  onRemove,
  onMove,
}: {
  prefix: string
  listTestId: string
  rows: SettingsEditableListRow[]
  addLabel: string
  onAdd: () => void
  onEdit: (id: string) => void
  onRemove: (id: string) => void
  onMove: (from: number, to: number) => void
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <>
      <div className="settings-list-container" data-testid={listTestId}>
        {rows.map((row, index) => (
          <div className="settings-list-item" key={row.id}>
            <div className="settings-list-item__left" style={{ cursor: 'default' }}>
              {row.icon}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: 'var(--cove-text)', fontWeight: 500 }}>{row.title}</span>
                <span style={{ fontSize: '11px', color: 'var(--cove-text-muted)' }}>
                  {row.subtitle}
                </span>
              </div>
            </div>

            <div className="settings-agent-order__actions">
              {row.toggles.map(toggle => (
                <Tooltip key={toggle.key} content={toggle.hint}>
                  <div
                    className="settings-quick-menu__toggle"
                    data-active={toggle.checked ? 'true' : 'false'}
                  >
                    {toggle.icon ?? <PowerIcon className="settings-quick-menu__toggle-icon" />}
                    <Toggle
                      data-testid={`${prefix}-${toggle.key}-${row.id}`}
                      checked={toggle.checked}
                      label={toggle.label}
                      onCheckedChange={toggle.onChange}
                    />
                  </div>
                </Tooltip>
              ))}

              <IconButton
                variant="secondary"
                label={t('settingsPanel.agent.moveUp')}
                data-testid={`${prefix}-move-up-${row.id}`}
                disabled={index === 0}
                onClick={() => onMove(index, index - 1)}
              >
                <ChevronUpIcon className="settings-agent-order__icon" />
              </IconButton>
              <IconButton
                variant="secondary"
                label={t('settingsPanel.agent.moveDown')}
                data-testid={`${prefix}-move-down-${row.id}`}
                disabled={index === rows.length - 1}
                onClick={() => onMove(index, index + 1)}
              >
                <ChevronDownIcon className="settings-agent-order__icon" />
              </IconButton>

              <Button
                variant="secondary"
                data-testid={`${prefix}-edit-${row.id}`}
                onClick={() => onEdit(row.id)}
              >
                {t('settingsPanel.quickMenu.edit')}
              </Button>
              <Button
                variant="secondary"
                data-testid={`${prefix}-remove-${row.id}`}
                onClick={() => onRemove(row.id)}
              >
                {t('common.remove')}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <div style={{ marginTop: 12 }}>
        <Button data-testid={`${prefix}-add`} onClick={onAdd}>
          <PlusIcon size={18} />
          {addLabel}
        </Button>
      </div>
    </>
  )
}

/** The editor window of one list entry; the fields are its children. */
export function SettingsEditorDialog({
  prefix,
  title,
  help,
  error,
  onDismiss,
  onSave,
  children,
}: {
  prefix: string
  title: string
  help: string
  error?: string | null
  onDismiss: () => void
  onSave: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <Dialog
      open
      backdropClassName="cove-window-backdrop"
      backdropTestId={`${prefix}-editor-backdrop`}
      className="cove-window"
      aria-label={title}
      onDismiss={onDismiss}
    >
      <h3>{title}</h3>
      <p className="cove-window__meta">{help}</p>

      {children}

      {error ? <p className="cove-window__error">{error}</p> : null}

      <div className="cove-window__actions">
        <Button variant="ghost" onClick={onDismiss}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" onClick={onSave}>
          {t('common.save')}
        </Button>
      </div>
    </Dialog>
  )
}

/** A label, a switch and a hint, as the editors show on/off options. */
export function SettingsEditorToggleField({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string
  label: string
  hint: string
  checked: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  return (
    <div className="cove-window__field-row">
      <div className="cove-window__label-row">
        <label htmlFor={id}>{label}</label>
        <Toggle id={id} checked={checked} label={label} onCheckedChange={onChange} />
      </div>
      <span className="cove-window__hint">{hint}</span>
    </div>
  )
}
