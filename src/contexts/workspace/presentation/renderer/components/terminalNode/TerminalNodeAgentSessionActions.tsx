import React, { useMemo, useRef, useState, type JSX } from 'react'
import {
  CheckIcon,
  FolderIcon,
  HistoryIcon,
  RefreshIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import { useTranslation } from '@app/renderer/i18n'
import { ViewportMenuSurface } from '@app/renderer/components/ViewportMenuSurface'
import type { AgentRuntimeStatus } from '../../types'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import {
  formatAgentSessionRowTime,
  groupAgentSessionsByDay,
  toAgentSessionDisplaySummary,
  toShortDirectoryLabel,
} from './agentSessionDisplay'
import { Dialog } from '@app/renderer/components/ui/Dialog'

interface TerminalNodeAgentSessionActionsProps {
  status: AgentRuntimeStatus | null
  currentDirectory: string | null
  currentResumeSessionId: string | null
  currentResumeSessionIdVerified: boolean
  onReloadSession?: () => Promise<void>
  onListSessions?: (limit?: number) => Promise<AgentSessionSummary[]>
  onSwitchSession?: (summary: AgentSessionSummary) => Promise<void>
  /** Called after a switch completes, with the session the window left when it was in the list. */
  onSessionSwitched?: (event: AgentSessionSwitchedEvent) => void
}

export interface AgentSessionSwitchedEvent {
  target: AgentSessionSummary
  previous: AgentSessionSummary | null
  /** Set when the switch did not happen; the window stayed on its session. */
  failure?: string
}

function toErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message
  }

  return fallback
}

export function TerminalNodeAgentSessionActions({
  status,
  currentDirectory,
  currentResumeSessionId,
  currentResumeSessionIdVerified,
  onReloadSession,
  onListSessions,
  onSwitchSession,
  onSessionSwitched,
}: TerminalNodeAgentSessionActionsProps): JSX.Element | null {
  const { t, i18n } = useTranslation()
  const listTriggerRef = useRef<HTMLButtonElement | null>(null)
  const [isReloading, setIsReloading] = useState(false)
  const [isLoadingSessions, setIsLoadingSessions] = useState(false)
  const [sessionLoadError, setSessionLoadError] = useState<string | null>(null)
  const [sessionMenuPoint, setSessionMenuPoint] = useState<{ x: number; y: number } | null>(null)
  const [sessions, setSessions] = useState<AgentSessionSummary[]>([])
  const [switchTarget, setSwitchTarget] = useState<AgentSessionSummary | null>(null)
  const [isSwitching, setIsSwitching] = useState(false)

  const canReload = typeof onReloadSession === 'function'
  const canListSessions =
    typeof onListSessions === 'function' && typeof onSwitchSession === 'function'
  const isBusy = status === 'restoring' || isReloading || isSwitching
  const normalizedCurrentDirectory =
    typeof currentDirectory === 'string' ? currentDirectory.trim() : ''

  // An unknown current folder counts as different: the switch asks rather than assume it matches.
  const isDirectoryMismatch = (summary: AgentSessionSummary): boolean =>
    normalizedCurrentDirectory !== summary.cwd
  const isCurrentSession = (summary: AgentSessionSummary): boolean =>
    currentResumeSessionIdVerified &&
    currentResumeSessionId === summary.sessionId &&
    normalizedCurrentDirectory === summary.cwd
  const switchTargetDisplay = useMemo(() => {
    return switchTarget ? toAgentSessionDisplaySummary(switchTarget) : null
  }, [switchTarget])

  const performSwitch = async (summary: AgentSessionSummary): Promise<void> => {
    if (!onSwitchSession) {
      return
    }

    const previous = sessions.find(isCurrentSession) ?? null
    setIsSwitching(true)

    try {
      await onSwitchSession(summary)
      onSessionSwitched?.({ target: summary, previous })
    } catch (error) {
      onSessionSwitched?.({
        target: summary,
        previous,
        failure: toErrorMessage(error, t('common.unknownError')),
      })
    } finally {
      setSwitchTarget(null)
      setIsSwitching(false)
    }
  }

  if (!canReload && !canListSessions) {
    return null
  }

  return (
    <>
      {canReload ? (
        <button
          type="button"
          className="terminal-node__action terminal-node__action--icon nodrag"
          data-testid="terminal-node-reload-session"
          aria-label={t('terminalNodeHeader.reloadSession')}
          title={
            isReloading
              ? t('terminalNodeHeader.reloadingSession')
              : t('terminalNodeHeader.reloadSession')
          }
          aria-busy={isReloading || undefined}
          disabled={isBusy}
          onClick={async event => {
            event.stopPropagation()
            if (isBusy || !onReloadSession) {
              return
            }

            setIsReloading(true)

            try {
              await onReloadSession()
            } finally {
              setIsReloading(false)
            }
          }}
        >
          {isReloading ? (
            <PixelSpinner className="terminal-node__action-icon" />
          ) : (
            <RefreshIcon className="terminal-node__action-icon" />
          )}
        </button>
      ) : null}

      {canListSessions ? (
        <button
          ref={listTriggerRef}
          type="button"
          className="terminal-node__action terminal-node__action--icon nodrag"
          data-testid="terminal-node-session-list"
          aria-label={t('terminalNodeHeader.sessionList')}
          title={
            isLoadingSessions
              ? t('terminalNodeHeader.loadingSessions')
              : t('terminalNodeHeader.sessionList')
          }
          aria-haspopup="menu"
          aria-expanded={sessionMenuPoint !== null}
          disabled={isBusy}
          onClick={async event => {
            event.stopPropagation()
            if (isBusy || !onListSessions) {
              return
            }

            if (sessionMenuPoint) {
              setSessionMenuPoint(null)
              return
            }

            const rect = event.currentTarget.getBoundingClientRect()
            setSessionMenuPoint({
              x: rect.right,
              y: rect.bottom + 6,
            })
            setSessionLoadError(null)
            setIsLoadingSessions(true)

            try {
              const nextSessions = await onListSessions(20)
              setSessions(nextSessions)
            } catch (error) {
              setSessions([])
              setSessionLoadError(toErrorMessage(error, t('common.unknownError')))
            } finally {
              setIsLoadingSessions(false)
            }
          }}
        >
          {isLoadingSessions ? (
            <PixelSpinner className="terminal-node__action-icon" />
          ) : (
            <HistoryIcon className="terminal-node__action-icon" />
          )}
        </button>
      ) : null}

      {sessionMenuPoint ? (
        <ViewportMenuSurface
          open={true}
          mobileTitle={t('terminalNodeHeader.sessionList')}
          className="workspace-context-menu terminal-node__session-menu"
          data-testid="terminal-node-session-menu"
          placement={{
            type: 'point',
            point: sessionMenuPoint,
            alignX: 'end',
            estimatedSize: {
              width: 420,
              height: 340,
            },
          }}
          onDismiss={() => {
            setSessionMenuPoint(null)
          }}
          dismissOnPointerDownOutside={true}
          dismissOnEscape={true}
          dismissIgnoreRefs={[listTriggerRef]}
        >
          <div className="workspace-context-menu__section-title">
            {t('terminalNodeHeader.sessionList')}
          </div>

          {isLoadingSessions ? (
            <div
              className="terminal-node__session-menu-state"
              data-testid="terminal-node-session-menu-loading"
            >
              <PixelSpinner className="workspace-context-menu__icon" />
              <span className="workspace-context-menu__label">
                {t('terminalNodeHeader.loadingSessions')}
              </span>
            </div>
          ) : null}

          {!isLoadingSessions && sessionLoadError ? (
            <div className="terminal-node__session-menu-state terminal-node__session-menu-state--error">
              <span className="terminal-node__session-menu-state-title">
                {t('terminalNodeHeader.sessionLoadFailed')}
              </span>
              <span className="terminal-node__session-menu-state-detail">{sessionLoadError}</span>
            </div>
          ) : null}

          {!isLoadingSessions && !sessionLoadError && sessions.length === 0 ? (
            <div
              className="terminal-node__session-menu-state"
              data-testid="terminal-node-session-menu-empty"
            >
              <span className="workspace-context-menu__label">
                {t('terminalNodeHeader.noSessions')}
              </span>
            </div>
          ) : null}

          {!isLoadingSessions && !sessionLoadError && sessions.length > 0
            ? (() => {
                const now = new Date()
                const current = sessions.filter(isCurrentSession)
                const groups = groupAgentSessionsByDay(
                  sessions.filter(summary => !isCurrentSession(summary)),
                  now,
                )
                const renderRow = (summary: AgentSessionSummary, isCurrent: boolean) => {
                  const display = toAgentSessionDisplaySummary(summary)
                  const time = formatAgentSessionRowTime(summary, now, i18n.language)
                  const showDirectory = isDirectoryMismatch(summary)

                  return (
                    <button
                      key={`${summary.sessionId}:${summary.cwd}`}
                      type="button"
                      className={`terminal-node__session-menu-item${isCurrent ? ' terminal-node__session-menu-item--current' : ''}`}
                      data-testid={`terminal-node-session-menu-item-${summary.sessionId}`}
                      title={[display.title, summary.sessionId].join('\n')}
                      disabled={isCurrent || isBusy}
                      onClick={() => {
                        if (isCurrent) {
                          return
                        }

                        setSessionMenuPoint(null)
                        if (isDirectoryMismatch(summary)) {
                          setSwitchTarget(summary)
                          return
                        }

                        void performSwitch(summary)
                      }}
                    >
                      <span className="workspace-context-menu__mark" aria-hidden="true">
                        {isCurrent ? <CheckIcon className="workspace-context-menu__icon" /> : null}
                      </span>
                      <span className="terminal-node__session-menu-item-content">
                        <span className="terminal-node__session-menu-item-row">
                          <span className="terminal-node__session-menu-item-title">
                            {display.title}
                          </span>
                          {isCurrent ? (
                            <span className="terminal-node__session-menu-item-badge">
                              {t('terminalNodeHeader.currentSession')}
                            </span>
                          ) : (
                            <span className="terminal-node__session-menu-item-time">
                              {time ?? t('terminalNodeHeader.sessionTimeUnknown')}
                            </span>
                          )}
                        </span>
                        {showDirectory ? (
                          <span
                            className="terminal-node__session-menu-item-directory"
                            title={summary.cwd}
                          >
                            <FolderIcon className="terminal-node__session-menu-item-directory-icon" />
                            {t('terminalNodeHeader.sessionInDirectory', {
                              directory: toShortDirectoryLabel(summary.cwd),
                            })}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  )
                }

                return (
                  <>
                    {current.map(summary => renderRow(summary, true))}
                    {groups.map(group => (
                      <React.Fragment key={group.key}>
                        <div className="terminal-node__session-menu-group">
                          {t(`terminalNodeHeader.sessionGroups.${group.key}`)}
                        </div>
                        {group.sessions.map(summary => renderRow(summary, false))}
                      </React.Fragment>
                    ))}
                    <div className="terminal-node__session-menu-footer">
                      {t('terminalNodeHeader.sessionCount', { count: sessions.length })}
                    </div>
                  </>
                )
              })()
            : null}
        </ViewportMenuSurface>
      ) : null}

      {switchTarget ? (
        <Dialog
          open
          backdropClassName="cove-window-backdrop terminal-node__session-switch-backdrop"
          backdropTestId="terminal-node-session-switch-confirm"
          className="cove-window terminal-node__session-switch-window"
          aria-label={t('terminalNodeHeader.sessionSwitchDialog.title')}
          dismissOnEscape={!isSwitching}
          dismissOnPointerDownOutside={!isSwitching}
          onDismiss={() => {
            if (isSwitching) {
              return
            }

            setSwitchTarget(null)
          }}
        >
          <h3>{t('terminalNodeHeader.sessionSwitchDialog.title')}</h3>
          <p className="cove-window__meta">
            {t('terminalNodeHeader.sessionSwitchDialog.description')}
          </p>

          <div className="terminal-node__session-switch-card">
            <span className="terminal-node__session-switch-card-title">
              {switchTargetDisplay?.title ?? switchTarget.sessionId}
            </span>
            <span className="terminal-node__session-switch-card-meta">
              {[
                formatAgentSessionRowTime(switchTarget, new Date(), i18n.language),
                switchTarget.sessionId,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>

          <p className="terminal-node__session-switch-note" title={switchTarget.cwd}>
            <FolderIcon className="terminal-node__session-switch-note-icon" />
            <span>
              {t('terminalNodeHeader.sessionSwitchDialog.directoryNote', {
                directory: toShortDirectoryLabel(switchTarget.cwd),
              })}
            </span>
          </p>

          <div className="cove-window__actions">
            <button
              type="button"
              className="cove-window__action cove-window__action--ghost"
              disabled={isSwitching}
              onClick={() => {
                setSwitchTarget(null)
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="cove-window__action"
              data-testid={`terminal-node-session-switch-confirm-submit-${switchTarget.sessionId}`}
              disabled={isSwitching || !onSwitchSession}
              onClick={() => {
                void performSwitch(switchTarget)
              }}
            >
              {isSwitching
                ? t('terminalNodeHeader.sessionSwitchDialog.switching')
                : t('terminalNodeHeader.sessionSwitchDialog.switch')}
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  )
}
