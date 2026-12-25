import React, { useRef } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { NodeDeleteConfirmationState } from '../types'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { WindowHeading } from '@app/renderer/components/WindowHeading'
import { TrashIcon } from '@app/renderer/components/ui/pixelIcons'

interface NodeDeleteConfirmationWindowProps {
  nodeDeleteConfirmation: NodeDeleteConfirmationState | null
  close: () => void
  confirmNodeDelete: () => Promise<void>
}

export function NodeDeleteConfirmationWindow({
  nodeDeleteConfirmation,
  close,
  confirmNodeDelete,
}: NodeDeleteConfirmationWindowProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const confirmRef = useRef<HTMLButtonElement>(null)

  if (!nodeDeleteConfirmation) {
    return null
  }

  const { nodeIds, primaryNodeTitle, loss } = nodeDeleteConfirmation
  const count = nodeIds.length
  const what = loss ?? 'window'
  const heading =
    count > 1 ? t('nodeDeleteDialog.deleteNodes', { count }) : t(`nodeDeleteDialog.titles.${what}`)
  const description =
    count > 1
      ? t('nodeDeleteDialog.multipleDescription', { count })
      : t(`nodeDeleteDialog.descriptions.${what}`, { title: primaryNodeTitle })
  const onlyCloses = count === 1 && (what === 'window' || what === 'agentTurn')

  const actions = (
    <>
      <button
        type="button"
        className="cove-window__action cove-window__action--ghost workspace-task-creator__action workspace-task-creator__action--ghost"
        data-testid="workspace-node-delete-cancel"
        onClick={() => {
          close()
        }}
      >
        {t('common.cancel')}
      </button>
      <button
        type="button"
        className="cove-window__action cove-window__action--danger workspace-task-creator__action workspace-task-creator__action--danger"
        data-testid="workspace-node-delete-confirm"
        ref={confirmRef}
        onKeyDown={event => {
          // Enter confirms. A space is what follows when the close key was meant for a word.
          if (event.key === ' ') {
            event.preventDefault()
          }
        }}
        onClick={() => {
          void confirmNodeDelete()
        }}
      >
        {onlyCloses ? t('common.close') : t('common.delete')}
      </button>
    </>
  )

  return (
    <Dialog
      open
      role="alertdialog"
      backdropClassName="cove-window-backdrop workspace-task-delete-backdrop workspace-task-creator-backdrop"
      className="cove-window workspace-task-delete workspace-task-creator"
      data-testid="workspace-node-delete-confirmation"
      aria-label={heading}
      aria-describedby="workspace-node-delete-description"
      initialFocusRef={confirmRef}
      onDismiss={() => {
        close()
      }}
    >
      <WindowHeading title={heading} icon={<TrashIcon size={18} />} />
      <p id="workspace-node-delete-description">{description}</p>
      <div className="cove-window__actions workspace-task-delete__actions workspace-task-creator__actions">
        {actions}
      </div>
    </Dialog>
  )
}
