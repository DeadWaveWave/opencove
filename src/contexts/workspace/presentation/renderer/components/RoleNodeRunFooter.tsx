import { useRef, useState, type JSX } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { Popover } from '@app/renderer/components/ui/Popover'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import { PlayIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { RoleRunRecord } from '../types'

/** "14:32" today, "12/18 14:32" before: a run list reads by recency, not by full dates. */
export function formatRoleRunTime(iso: string, now: Date, locale?: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) {
    return ''
  }

  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
  if (date.toDateString() === now.toDateString()) {
    return time
  }

  return `${date.toLocaleDateString(locale, { month: 'numeric', day: 'numeric' })} ${time}`
}

/**
 * The role window's footer: Run (which says it is starting, and can't be pressed twice), and the
 * run count, which opens the list of runs. A run whose agent window is still on the canvas can be
 * shown from the list; Run then reads "Run again", so a second agent is a choice, not an accident.
 */
export function RoleNodeRunFooter({
  runHistory,
  liveAgentNodeIds,
  isLaunching,
  disabled,
  onRun,
  onLocateAgent,
  formatProvider,
}: {
  runHistory: RoleRunRecord[]
  liveAgentNodeIds: ReadonlySet<string>
  isLaunching: boolean
  disabled: boolean
  onRun: () => void
  onLocateAgent: (agentNodeId: string) => void
  formatProvider: (provider: NonNullable<RoleRunRecord['provider']>) => string
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const historyButtonRef = useRef<HTMLButtonElement | null>(null)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)
  const latestRun = runHistory[0] ?? null
  const isLatestAgentOpen = Boolean(
    latestRun?.agentNodeId && liveAgentNodeIds.has(latestRun.agentNodeId),
  )
  const now = new Date()
  const locale = i18n.language

  return (
    <div className="role-node__footer">
      <Button
        variant="primary"
        className="role-node__run nodrag"
        data-testid="role-node-run"
        data-launching={isLaunching ? 'true' : undefined}
        disabled={disabled || isLaunching}
        onClick={event => {
          event.stopPropagation()
          onRun()
        }}
      >
        {isLaunching ? <PixelSpinner /> : <PlayIcon />}
        <span>
          {isLaunching
            ? t('roleNode.launching')
            : isLatestAgentOpen
              ? t('roleNode.runAgain')
              : t('roleNode.run')}
        </span>
      </Button>
      {latestRun ? (
        <>
          <Button
            ref={historyButtonRef}
            variant="ghost"
            size="sm"
            className="role-node__history nodrag"
            data-testid="role-node-history"
            aria-expanded={isHistoryOpen}
            onClick={event => {
              event.stopPropagation()
              setIsHistoryOpen(open => !open)
            }}
          >
            {t('roleNode.runCount', {
              count: runHistory.length,
              timestamp: formatRoleRunTime(latestRun.createdAt, now, locale),
            })}
          </Button>
          <Popover
            open={isHistoryOpen}
            anchorRef={historyButtonRef}
            side="top"
            align="end"
            className="role-node__history-popover"
            data-testid="role-node-history-popover"
            onDismiss={() => setIsHistoryOpen(false)}
          >
            <div className="role-node__history-title">{t('roleNode.runHistoryTitle')}</div>
            {/* The popover is portalled, but React still bubbles its clicks to the role window,
                which would select itself after Locate selected the agent. */}
            <ol
              className="role-node__history-list nodrag"
              onClick={event => {
                event.stopPropagation()
              }}
            >
              {runHistory.map(record => {
                const isOpen = Boolean(
                  record.agentNodeId && liveAgentNodeIds.has(record.agentNodeId),
                )
                return (
                  <li
                    key={record.id}
                    className="role-node__history-item"
                    data-testid={`role-node-history-item-${record.id}`}
                  >
                    <span className="role-node__history-item-main">
                      <span className="role-node__history-item-input">
                        {record.input.trim().length > 0
                          ? record.input.trim()
                          : t('roleNode.runHistoryNoInput')}
                      </span>
                      <span className="role-node__history-item-meta">
                        {formatRoleRunTime(record.createdAt, now, locale)}
                        {record.provider ? ` · ${formatProvider(record.provider)}` : ''}
                        {' · '}
                        {isOpen ? t('roleNode.runHistoryOpen') : t('roleNode.runHistoryClosed')}
                      </span>
                    </span>
                    {isOpen && record.agentNodeId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        data-testid={`role-node-history-locate-${record.id}`}
                        onClick={() => {
                          setIsHistoryOpen(false)
                          onLocateAgent(record.agentNodeId!)
                        }}
                      >
                        {t('roleNode.locateAgent')}
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ol>
          </Popover>
        </>
      ) : (
        <div className="role-node__history role-node__history--empty">{t('roleNode.noRuns')}</div>
      )}
    </div>
  )
}
