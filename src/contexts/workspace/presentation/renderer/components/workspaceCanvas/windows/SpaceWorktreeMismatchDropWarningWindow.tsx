import React, { useEffect, useMemo, useState } from 'react'
import { WarningIcon } from '@app/renderer/components/ui/pixelIcons'
import { AnchoredOperationPopover } from '@app/renderer/components/AnchoredOperationPopover'
import { Checkbox } from '@app/renderer/components/ui/Checkbox'
import { useTranslation } from '@app/renderer/i18n'
import { useAppState } from '@app/renderer/appStatePort/appStatePort'
import type { SpaceWorktreeMismatchDropWarningState } from '../types'

export function SpaceWorktreeMismatchDropWarningWindow({
  warning,
  onCancel,
  onContinue,
}: {
  warning: SpaceWorktreeMismatchDropWarningState | null
  onCancel: () => void
  onContinue: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const [dontShowAgain, setDontShowAgain] = useState(false)

  useEffect(() => {
    setDontShowAgain(false)
  }, [warning?.spaceId])

  const windowSummary = useMemo(() => {
    if (!warning) {
      return ''
    }

    return [
      t('worktree.archiveAgents', { count: warning.agentCount }),
      t('worktree.archiveTerminals', { count: warning.terminalCount }),
    ].join(' · ')
  }, [t, warning])

  if (!warning) {
    return null
  }

  return (
    <AnchoredOperationPopover
      anchor={warning.anchor}
      ariaLabel={t('spaceDropGuard.title', { name: warning.spaceName })}
      className="workspace-space-drop-guard-popover"
      estimatedHeight={280}
      onDismiss={onCancel}
      testId="space-worktree-mismatch-drop-warning"
    >
      <section className="workspace-operation-guard">
        <header className="workspace-operation-guard__header">
          <span className="workspace-operation-guard__icon" aria-hidden="true">
            <WarningIcon size={18} />
          </span>
          <div>
            <h3>{t('spaceDropGuard.title', { name: warning.spaceName })}</h3>
            <p>{windowSummary}</p>
          </div>
        </header>
        <p className="workspace-operation-guard__lead">
          {t('spaceDropGuard.description', {
            badge: t('terminalNodeHeader.directoryMismatch'),
          })}
        </p>

        <Checkbox
          className="workspace-operation-guard__checkbox"
          data-testid="space-worktree-mismatch-drop-warning-dont-show-again"
          checked={dontShowAgain}
          onCheckedChange={setDontShowAgain}
        >
          <strong>{t('spaceDropGuard.dontShowAgain')}</strong>
        </Checkbox>

        <div className="workspace-operation-guard__actions">
          <button
            type="button"
            className="cove-window__action cove-window__action--ghost"
            data-testid="space-worktree-mismatch-drop-warning-cancel"
            onClick={() => {
              onCancel()
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            autoFocus
            className="cove-window__action cove-window__action--primary"
            data-testid="space-worktree-mismatch-drop-warning-continue"
            onClick={() => {
              if (dontShowAgain) {
                useAppState.getState().setAgentSettings(prev => ({
                  ...prev,
                  hideWorktreeMismatchDropWarning: true,
                }))
              }

              onContinue()
            }}
          >
            {t('spaceDropGuard.move')}
          </button>
        </div>
      </section>
    </AnchoredOperationPopover>
  )
}
