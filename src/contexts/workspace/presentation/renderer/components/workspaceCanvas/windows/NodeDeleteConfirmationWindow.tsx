import React from 'react'
import { useTranslation, type TranslateFn } from '@app/renderer/i18n'
import type { NodeDeleteConfirmationState } from '../types'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { WindowHeading } from '@app/renderer/components/WindowHeading'
import { CloseIcon, TrashIcon } from '@app/renderer/components/ui/pixelIcons'

interface NodeDeleteConfirmationWindowProps {
  nodeDeleteConfirmation: NodeDeleteConfirmationState | null
  close: () => void
  confirmNodeDelete: () => Promise<void>
}

function renderDescription(
  nodeDeleteConfirmation: NodeDeleteConfirmationState,
  t: TranslateFn,
): React.JSX.Element | string {
  const { nodeIds, primaryNodeKind, primaryNodeTitle, unfinishedAgentRun } = nodeDeleteConfirmation
  if (unfinishedAgentRun) {
    return t(`nodeDeleteDialog.closeDescription.${unfinishedAgentRun}`, { title: primaryNodeTitle })
  }

  if (nodeIds.length > 1) {
    return t('nodeDeleteDialog.multipleDescription', { count: nodeIds.length })
  }

  if (primaryNodeKind === 'task') {
    return (
      <>
        {t('nodeDeleteDialog.taskDescriptionPrefix')} <strong>{primaryNodeTitle}</strong>.
      </>
    )
  }

  return (
    <>
      {t('nodeDeleteDialog.nodeDescriptionPrefix', { kind: primaryNodeKind })}{' '}
      <strong>{primaryNodeTitle}</strong>.
    </>
  )
}

export function NodeDeleteConfirmationWindow({
  nodeDeleteConfirmation,
  close,
  confirmNodeDelete,
}: NodeDeleteConfirmationWindowProps): React.JSX.Element | null {
  const { t } = useTranslation()

  if (!nodeDeleteConfirmation) {
    return null
  }

  const isClose = nodeDeleteConfirmation.unfinishedAgentRun !== null
  const heading = isClose
    ? t('nodeDeleteDialog.closeWindowQuestion')
    : nodeDeleteConfirmation.nodeIds.length > 1
      ? t('nodeDeleteDialog.deleteNodes', { count: nodeDeleteConfirmation.nodeIds.length })
      : nodeDeleteConfirmation.primaryNodeKind === 'task'
        ? t('nodeDeleteDialog.deleteTask')
        : t('nodeDeleteDialog.deleteNode')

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
        {isClose ? t('nodeDeleteDialog.keepOpen') : t('common.cancel')}
      </button>
      <button
        type="button"
        className="cove-window__action cove-window__action--danger workspace-task-creator__action workspace-task-creator__action--danger"
        data-testid="workspace-node-delete-confirm"
        onClick={() => {
          void confirmNodeDelete()
        }}
      >
        {isClose ? t('nodeDeleteDialog.closeWindow') : t('common.delete')}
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
      onDismiss={() => {
        close()
      }}
    >
      <WindowHeading
        title={heading}
        icon={isClose ? <CloseIcon size={18} /> : <TrashIcon size={18} />}
      />
      <p id="workspace-node-delete-description">{renderDescription(nodeDeleteConfirmation, t)}</p>
      <div className="cove-window__actions workspace-task-delete__actions workspace-task-creator__actions">
        {actions}
      </div>
    </Dialog>
  )
}
