import React, { useCallback, useEffect, useState } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { TextAreaField, TextField } from '@app/renderer/components/ui/TextField'
import { Toggle } from '@app/renderer/components/ui/Toggle'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  PackageIcon,
  PlusIcon,
  PowerIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { validateOpenTargets } from '@contexts/workspace/domain'
import type { OpenTarget, OpenTargetFieldError } from '@shared/contracts/dto'
import { SettingsGroup } from './SettingsGroup'
import { moveItem } from './quickMenu/moveItem'
import { getOpenTargetsBridge } from './openTargetsApi'

type OpenInDraft = {
  id: string
  name: string
  program: string
  argsText: string
  enabled: boolean
}

type FieldMessages = Partial<Record<'name' | 'program' | 'args', string>>

type SectionState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'ready'; targets: OpenTarget[]; recovered: boolean }

function toDraft(target: OpenTarget): OpenInDraft {
  return {
    id: target.id,
    name: target.name,
    program: target.program,
    argsText: target.args.join('\n'),
    enabled: target.enabled,
  }
}

/** One argument per line; the line break at the end of the text is not an argument. */
function parseArgsText(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

function fromDraft(draft: OpenInDraft): OpenTarget {
  return {
    id: draft.id,
    name: draft.name.trim(),
    program: draft.program.trim(),
    args: parseArgsText(draft.argsText),
    enabled: draft.enabled,
  }
}

export function OpenInSection(): React.JSX.Element {
  const { t } = useTranslation()
  const [state, setState] = useState<SectionState>(() =>
    getOpenTargetsBridge() ? { status: 'loading' } : { status: 'unavailable' },
  )
  const [editor, setEditor] = useState<{
    mode: 'create' | 'edit'
    draft: OpenInDraft
    errors: FieldMessages
  } | null>(null)
  const [listError, setListError] = useState<string | null>(null)

  useEffect(() => {
    const bridge = getOpenTargetsBridge()
    if (!bridge) {
      return
    }

    let active = true
    void bridge
      .read()
      .then(result => {
        if (active) {
          setState({
            status: 'ready',
            targets: result.targets,
            recovered: result.recoveredFromCorruption,
          })
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: 'ready', targets: [], recovered: false })
        }
      })

    return () => {
      active = false
    }
  }, [])

  const describeErrors = useCallback(
    (errors: readonly OpenTargetFieldError[]): FieldMessages => {
      const messages: FieldMessages = {}
      for (const error of errors) {
        if (error.field === 'targets' || messages[error.field]) {
          continue
        }

        if (error.reason === 'required') {
          messages[error.field] =
            error.field === 'name'
              ? t('settingsPanel.openIn.errors.nameRequired')
              : t('settingsPanel.openIn.errors.programRequired')
        } else if (error.reason === 'invalid_placeholder') {
          messages[error.field] = t('settingsPanel.openIn.errors.argsInvalid', {
            line: error.line ?? 1,
          })
        } else if (error.reason === 'too_long') {
          messages[error.field] = t('settingsPanel.openIn.errors.tooLong')
        } else if (error.reason === 'too_many') {
          messages[error.field] = t('settingsPanel.openIn.errors.tooMany')
        } else {
          messages[error.field] = t('settingsPanel.openIn.errors.invalidCharacters')
        }
      }
      return messages
    },
    [t],
  )

  /** Saves the whole list through Main; the answer is the field errors, or null when saved. */
  const save = useCallback(
    async (next: OpenTarget[]): Promise<FieldMessages | null> => {
      const bridge = getOpenTargetsBridge()
      if (!bridge) {
        return null
      }

      try {
        const result = await bridge.write({ targets: next })
        if (!result.ok) {
          return describeErrors(result.errors)
        }

        setListError(null)
        setState(previous => ({
          status: 'ready',
          targets: result.targets,
          recovered: previous.status === 'ready' ? previous.recovered : false,
        }))
        return null
      } catch {
        setListError(t('settingsPanel.openIn.errors.saveFailed'))
        return null
      }
    },
    [describeErrors, t],
  )

  if (state.status === 'unavailable') {
    return (
      <SettingsGroup id="settings-section-open-in" title={t('settingsPanel.openIn.title')}>
        <p className="settings-panel__group-description" data-testid="settings-open-in-unavailable">
          {t('settingsPanel.openIn.unavailable')}
        </p>
      </SettingsGroup>
    )
  }

  if (state.status === 'loading') {
    return (
      <SettingsGroup id="settings-section-open-in" title={t('settingsPanel.openIn.title')}>
        <span data-testid="settings-open-in-loading" aria-busy="true" />
      </SettingsGroup>
    )
  }

  const { targets, recovered } = state

  const openCreate = () => {
    setEditor({
      mode: 'create',
      draft: { id: crypto.randomUUID(), name: '', program: '', argsText: '', enabled: true },
      errors: {},
    })
  }

  const updateDraft = (changes: Partial<OpenInDraft>) => {
    setEditor(previous =>
      previous ? { ...previous, draft: { ...previous.draft, ...changes }, errors: {} } : null,
    )
  }

  const saveDraft = async () => {
    if (!editor) {
      return
    }

    const candidate = fromDraft(editor.draft)
    const validation = validateOpenTargets([candidate])
    if (!validation.ok) {
      setEditor({ ...editor, errors: describeErrors(validation.errors) })
      return
    }

    const next =
      editor.mode === 'create'
        ? [...targets, candidate]
        : targets.map(existing => (existing.id === candidate.id ? candidate : existing))
    const errors = await save(next)
    if (errors === null) {
      setEditor(null)
      return
    }

    setEditor(previous => (previous ? { ...previous, errors } : null))
  }

  const toggleId = editor ? `settings-open-in-enabled-draft-${editor.draft.id}` : undefined

  return (
    <SettingsGroup
      id="settings-section-open-in"
      title={t('settingsPanel.openIn.title')}
      description={t('settingsPanel.openIn.help')}
    >
      {recovered ? (
        <p className="settings-panel__group-description" data-testid="settings-open-in-recovered">
          {t('settingsPanel.openIn.recovered')}
        </p>
      ) : null}

      <div className="settings-list-container" data-testid="settings-open-in-list">
        {targets.map((target, index) => (
          <div className="settings-list-item" key={target.id}>
            <div className="settings-list-item__left" style={{ cursor: 'default' }}>
              <PackageIcon className="workspace-context-menu__icon" />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ color: 'var(--cove-text)', fontWeight: 500 }}>{target.name}</span>
                <span style={{ fontSize: '11px', color: 'var(--cove-text-muted)' }}>
                  {target.program}
                </span>
              </div>
            </div>

            <div className="settings-agent-order__actions">
              <div
                className="settings-quick-menu__toggle"
                data-active={target.enabled ? 'true' : 'false'}
              >
                <PowerIcon className="settings-quick-menu__toggle-icon" />
                <Toggle
                  data-testid={`settings-open-in-enabled-${target.id}`}
                  checked={target.enabled}
                  label={`${target.name} ${t('settingsPanel.openIn.enabled')}`}
                  onCheckedChange={enabled => {
                    void save(
                      targets.map(existing =>
                        existing.id === target.id ? { ...existing, enabled } : existing,
                      ),
                    )
                  }}
                />
              </div>

              <IconButton
                variant="secondary"
                label={t('settingsPanel.agent.moveUp')}
                data-testid={`settings-open-in-move-up-${target.id}`}
                disabled={index === 0}
                onClick={() => void save(moveItem(targets, index, index - 1))}
              >
                <ChevronUpIcon className="settings-agent-order__icon" />
              </IconButton>
              <IconButton
                variant="secondary"
                label={t('settingsPanel.agent.moveDown')}
                data-testid={`settings-open-in-move-down-${target.id}`}
                disabled={index === targets.length - 1}
                onClick={() => void save(moveItem(targets, index, index + 1))}
              >
                <ChevronDownIcon className="settings-agent-order__icon" />
              </IconButton>

              <Button
                variant="secondary"
                data-testid={`settings-open-in-edit-${target.id}`}
                onClick={() => setEditor({ mode: 'edit', draft: toDraft(target), errors: {} })}
              >
                {t('settingsPanel.quickMenu.edit')}
              </Button>
              <Button
                variant="secondary"
                data-testid={`settings-open-in-remove-${target.id}`}
                onClick={() => void save(targets.filter(existing => existing.id !== target.id))}
              >
                {t('common.remove')}
              </Button>
            </div>
          </div>
        ))}
      </div>

      {listError ? (
        <p className="cove-window__error" data-testid="settings-open-in-error">
          {listError}
        </p>
      ) : null}

      <div style={{ marginTop: 12 }}>
        <Button data-testid="settings-open-in-add" onClick={openCreate}>
          <PlusIcon size={18} />
          {t('settingsPanel.openIn.add')}
        </Button>
      </div>

      {editor ? (
        <Dialog
          open
          backdropClassName="cove-window-backdrop"
          backdropTestId="settings-open-in-editor-backdrop"
          className="cove-window"
          aria-label={
            editor.mode === 'create'
              ? t('settingsPanel.openIn.createTitle')
              : t('settingsPanel.openIn.editTitle')
          }
          onDismiss={() => setEditor(null)}
        >
          <h3>
            {editor.mode === 'create'
              ? t('settingsPanel.openIn.createTitle')
              : t('settingsPanel.openIn.editTitle')}
          </h3>
          <p className="cove-window__meta">{t('settingsPanel.openIn.editorHelp')}</p>

          <TextField
            label={t('settingsPanel.openIn.nameLabel')}
            id="settings-open-in-name"
            value={editor.draft.name}
            placeholder={t('settingsPanel.openIn.namePlaceholder')}
            error={editor.errors.name}
            onChange={event => updateDraft({ name: event.target.value })}
          />

          <TextField
            label={t('settingsPanel.openIn.programLabel')}
            id="settings-open-in-program"
            value={editor.draft.program}
            placeholder={t('settingsPanel.openIn.programPlaceholder')}
            description={t('settingsPanel.openIn.programHelp')}
            error={editor.errors.program}
            onChange={event => updateDraft({ program: event.target.value })}
          />

          <TextAreaField
            label={t('settingsPanel.openIn.argsLabel')}
            id="settings-open-in-args"
            value={editor.draft.argsText}
            placeholder={t('settingsPanel.openIn.argsPlaceholder')}
            description={t('settingsPanel.openIn.argsHelp')}
            error={editor.errors.args}
            onChange={event => updateDraft({ argsText: event.target.value })}
          />

          <div className="cove-window__field-row">
            <div className="cove-window__label-row">
              <label htmlFor={toggleId}>{t('settingsPanel.openIn.enabled')}</label>
              <Toggle
                id={toggleId}
                checked={editor.draft.enabled}
                label={t('settingsPanel.openIn.enabled')}
                onCheckedChange={enabled => updateDraft({ enabled })}
              />
            </div>
            <span className="cove-window__hint">{t('settingsPanel.openIn.enabledHelp')}</span>
          </div>

          <div className="cove-window__actions">
            <Button variant="ghost" onClick={() => setEditor(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="primary" onClick={() => void saveDraft()}>
              {t('common.save')}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </SettingsGroup>
  )
}
