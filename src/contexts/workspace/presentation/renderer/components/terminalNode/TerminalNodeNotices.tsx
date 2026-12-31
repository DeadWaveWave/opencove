import React, { useState, type JSX } from 'react'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import type { AgentRecoveryIssue } from '@shared/contracts/dto'
import { OUTSIDE_MOUNT_MESSAGE_KEYS } from '@shared/errors/terminalSpawnError'
import { TerminalNodeAgentErrorNotice } from './TerminalNodeAgentLifecycle'

interface TerminalNodeNoticesProps {
  isAgentNode: boolean
  /** The frame's translator; the frame owns the i18n dependency. */
  t: (key: string, options?: Record<string, string>) => string
  sessionId: string
  /** Whether the agent runs in the window now, so an error did not end it. */
  isAgentRunning: boolean
  lastError: string | null
  recoveryIssue: AgentRecoveryIssue | null
  /** The folder `onApproveFolder` approves; named in the message. */
  approvalFolder: string | null
  onReloadSession?: () => Promise<void>
  /** Approves the folder the window starts in (the human-only approval); offered with `approved_path_required`. */
  onApproveFolder?: () => Promise<void>
  /** Prepares the window again; offered when it has no session and a reload cannot start one. */
  onRetryPreparation?: () => Promise<void>
  /** The last notice of the stack (the geometry notice). */
  children?: React.ReactNode
}

function RecoveryAction({
  label,
  onAction,
  onFailure,
}: {
  label: string
  onAction: () => Promise<void>
  onFailure?: (message: string) => void
}): JSX.Element {
  return (
    <button
      type="button"
      className="terminal-node__recovery-issue-action nodrag"
      onClick={() => {
        // A failed action says why, in the window; it is never a swallowed promise.
        void onAction().then(
          () => onFailure?.(''),
          (error: unknown) => onFailure?.(toErrorMessage(error)),
        )
      }}
    >
      {label}
    </button>
  )
}

/**
 * Every notice a window shows between its title bar and its body, in stack order: agent error,
 * recovery issue, action error, then the caller's own (the geometry notice). The frame renders
 * them inside its overlay stack, which takes no layout space: no notice may change the size of the
 * box the terminal fits into. The notices are derived UI; `actionError` is their only state.
 */
export function TerminalNodeNotices({
  isAgentNode,
  t,
  sessionId,
  isAgentRunning,
  lastError,
  recoveryIssue,
  approvalFolder,
  onReloadSession,
  onApproveFolder,
  onRetryPreparation,
  children,
}: TerminalNodeNoticesProps): JSX.Element {
  const [actionError, setActionError] = useState('')
  const showsApprovalPrompt = recoveryIssue === 'approved_path_required'
  // A terminal that did not start for another reason says why too, never a silent blank.
  const showsLaunchFailure =
    !isAgentNode && !showsApprovalPrompt && sessionId.trim().length === 0 && !!lastError

  const outcome =
    recoveryIssue === 'session_unconfirmed'
      ? 'unconfirmed'
      : isAgentRunning && recoveryIssue === null
        ? 'not_reloaded'
        : 'not_started'
  // A reload that is refused for its location gives the reason as the agent's error. An error about
  // anything else says nothing of the location, so this stays beside it.
  const showsOutsideLocation =
    (recoveryIssue === 'space_outside_worker_mount' ||
      recoveryIssue === 'directory_outside_worker_mount') &&
    !(isAgentNode && Object.values(OUTSIDE_MOUNT_MESSAGE_KEYS).some(key => t(key) === lastError))
  const prepareAgain =
    onRetryPreparation &&
    (() =>
      onRetryPreparation().then(
        () => setActionError(''),
        (error: unknown) => setActionError(toErrorMessage(error)),
      ))

  return (
    <>
      {isAgentNode && lastError ? (
        <TerminalNodeAgentErrorNotice
          message={lastError}
          outcome={outcome}
          onRetry={
            outcome === 'unconfirmed' || (outcome === 'not_started' && recoveryIssue === null)
              ? (prepareAgain ?? onReloadSession)
              : undefined
          }
        />
      ) : null}
      {isAgentNode && recoveryIssue === 'codex_writer_locked' ? (
        <div className="terminal-node__recovery-issue" role="status">
          <span>{t('terminalNode.writerLockRecoveryMessage')}</span>
          {onReloadSession ? (
            <RecoveryAction label={t('terminalNode.retryRecovery')} onAction={onReloadSession} />
          ) : null}
        </div>
      ) : null}
      {recoveryIssue === 'remote_worker_unavailable' ? (
        <div className="terminal-node__recovery-issue" role="status">
          <span>{t('terminalNode.remoteWorkerRecoveryMessage')}</span>
          {isAgentNode && onReloadSession ? (
            <RecoveryAction label={t('terminalNode.retryRecovery')} onAction={onReloadSession} />
          ) : null}
        </div>
      ) : null}
      {showsOutsideLocation ? (
        // The Worker may be fine: nothing to reconnect or retry, only a mount or a folder to change.
        <div className="terminal-node__recovery-issue" role="status">
          <span>
            {t(
              recoveryIssue === 'space_outside_worker_mount'
                ? 'messages.spaceOutsideWorkerMount'
                : 'messages.directoryOutsideWorkerMount',
            )}
          </span>
        </div>
      ) : null}
      {showsApprovalPrompt ? (
        <div className="terminal-node__recovery-issue" role="status">
          <span>
            {approvalFolder
              ? t('terminalNode.approvedPathRequiredMessage', { path: approvalFolder })
              : t('terminalNode.approvedPathRequiredNoFolderMessage')}
          </span>
          {onApproveFolder || onRetryPreparation ? (
            <span className="terminal-node__recovery-issue-actions">
              {onApproveFolder ? (
                <RecoveryAction
                  label={t('terminalNode.approveFolder')}
                  onAction={onApproveFolder}
                  onFailure={setActionError}
                />
              ) : null}
              {onRetryPreparation ? (
                <RecoveryAction
                  label={t('terminalNode.retryStart')}
                  onAction={onRetryPreparation}
                  onFailure={setActionError}
                />
              ) : null}
            </span>
          ) : null}
        </div>
      ) : null}
      {showsLaunchFailure ? (
        <div className="terminal-node__recovery-issue" role="status">
          <span>
            {outcome === 'unconfirmed'
              ? t('terminalNode.terminalUnconfirmed', { reason: lastError })
              : lastError}
          </span>
          {onRetryPreparation ? (
            <RecoveryAction
              label={t('terminalNode.retryStart')}
              onAction={onRetryPreparation}
              onFailure={setActionError}
            />
          ) : null}
        </div>
      ) : null}
      {actionError ? (
        <div className="terminal-node__error" role="alert">
          {actionError}
        </div>
      ) : null}
      {children}
    </>
  )
}
