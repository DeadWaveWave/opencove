import React, { useCallback, useEffect, useState } from 'react'
import { TextAreaField, TextField } from '@app/renderer/components/ui/TextField'
import { PackageIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { validateOpenTargets } from '@contexts/workspace/domain'
import type { OpenTarget, OpenTargetFieldError } from '@shared/contracts/dto'
import {
  SettingsEditableList,
  SettingsEditorDialog,
  SettingsEditorToggleField,
  type SettingsEditableListRow,
} from './SettingsEditableList'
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
  | { status: 'unreadable' }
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
        // The stored list could not be read: show that, and never save over it.
        if (active) {
          setState({ status: 'unreadable' })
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
        } else if (error.reason === 'relative_program') {
          messages[error.field] = t('settingsPanel.openIn.errors.relativeProgram')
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

  /** Saves the whole list through Main; the answer is the field errors, or whether it was saved. */
  const save = useCallback(
    async (next: OpenTarget[]): Promise<FieldMessages | 'saved' | 'failed'> => {
      const bridge = getOpenTargetsBridge()
      if (!bridge) {
        return 'failed'
      }

      try {
        const result = await bridge.write({ targets: next })
        if (!result.ok) {
          return describeErrors(result.errors)
        }

        setListError(null)
        setState({
          status: 'ready',
          // Saving replaces the list, so the "set aside" notice is over.
          targets: result.targets,
          recovered: false,
        })
        return 'saved'
      } catch {
        setListError(t('settingsPanel.openIn.errors.saveFailed'))
        return 'failed'
      }
    },
    [describeErrors, t],
  )

  if (state.status === 'unavailable' || state.status === 'unreadable') {
    return (
      <SettingsGroup id="settings-section-open-in" title={t('settingsPanel.openIn.title')}>
        <p
          className="settings-panel__group-description"
          data-testid={
            state.status === 'unavailable'
              ? 'settings-open-in-unavailable'
              : 'settings-open-in-unreadable'
          }
        >
          {state.status === 'unavailable'
            ? t('settingsPanel.openIn.unavailable')
            : t('settingsPanel.openIn.errors.readFailed')}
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
    const outcome = await save(next)
    if (outcome === 'saved') {
      setEditor(null)
    } else if (outcome !== 'failed') {
      setEditor(previous => (previous ? { ...previous, errors: outcome } : null))
    }
  }

  const rows: SettingsEditableListRow[] = targets.map(target => ({
    id: target.id,
    icon: <PackageIcon className="workspace-context-menu__icon" />,
    title: target.name,
    subtitle: target.program,
    toggles: [
      {
        key: 'enabled',
        hint: t('settingsPanel.openIn.enabled'),
        label: `${target.name} ${t('settingsPanel.openIn.enabled')}`,
        checked: target.enabled,
        onChange: enabled => {
          void save(
            targets.map(existing =>
              existing.id === target.id ? { ...existing, enabled } : existing,
            ),
          )
        },
      },
    ],
  }))

  const toggleId = editor
    ? `settings-open-in-enabled-draft-${editor.draft.id}`
    : 'settings-open-in-enabled-draft'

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

      <SettingsEditableList
        prefix="settings-open-in"
        listTestId="settings-open-in-list"
        rows={rows}
        addLabel={t('settingsPanel.openIn.add')}
        onAdd={openCreate}
        onEdit={id => {
          const target = targets.find(existing => existing.id === id)
          if (target) {
            setEditor({ mode: 'edit', draft: toDraft(target), errors: {} })
          }
        }}
        onRemove={id => void save(targets.filter(existing => existing.id !== id))}
        onMove={(from, to) => void save(moveItem(targets, from, to))}
      />

      {listError ? (
        <p className="cove-window__error" data-testid="settings-open-in-error">
          {listError}
        </p>
      ) : null}

      {editor ? (
        <SettingsEditorDialog
          prefix="settings-open-in"
          title={
            editor.mode === 'create'
              ? t('settingsPanel.openIn.createTitle')
              : t('settingsPanel.openIn.editTitle')
          }
          help={t('settingsPanel.openIn.editorHelp')}
          onDismiss={() => setEditor(null)}
          onSave={() => void saveDraft()}
        >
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

          <SettingsEditorToggleField
            id={toggleId}
            label={t('settingsPanel.openIn.enabled')}
            hint={t('settingsPanel.openIn.enabledHelp')}
            checked={editor.draft.enabled}
            onChange={enabled => updateDraft({ enabled })}
          />
        </SettingsEditorDialog>
      ) : null}
    </SettingsGroup>
  )
}
