import React from 'react'
import { agentAttentionLabelKey } from '@contexts/workspace/presentation/renderer/utils/agentAttentionLabel'
import { Button } from '@app/renderer/components/ui/Button'
import { useTranslation } from '@app/renderer/i18n'
import { NodeKindIcon } from '@contexts/workspace/presentation/renderer/components/shared/NodeKindIcon'
import { useAgentRun } from '../hooks/useAgentRun'
import { useAgentWaitingSinceStore, useMinuteClock } from '../hooks/useAgentWaitingSince'
import type { AgentActivityReference, AgentActivitySummary } from '../utils/agentActivitySummary'
import { describeWaitDuration, resolveWaitDuration } from '../utils/waitDuration'
import { AgentStatusMark } from './AgentStatusMark'

const ROW_SELECTOR = '[data-agent-activity-row]'

/** Up, down, Home and End walk the rows; the walk wraps at either end. */
function moveRowFocus(event: React.KeyboardEvent<HTMLElement>): void {
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(ROW_SELECTOR))
  if (rows.length === 0) {
    return
  }
  const current = rows.indexOf(document.activeElement as HTMLElement)
  const next =
    event.key === 'ArrowDown'
      ? (current + 1) % rows.length
      : event.key === 'ArrowUp'
        ? (current - 1 + rows.length) % rows.length
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
            : null
  if (next === null) {
    return
  }
  event.preventDefault()
  rows[next]?.focus()
}

export function focusFirstAgentActivityRow(list: HTMLElement | null): void {
  list?.querySelector<HTMLElement>(ROW_SELECTOR)?.focus()
}

/** The question a blocked Agent asks, in its own words, when its provider reported them. */
function BlockedQuestion({ sessionId }: { sessionId: string | null }): React.JSX.Element | null {
  const summary = useAgentRun(sessionId)?.blockedSummary
  const question = summary?.kind === 'question' ? summary.questions[0]?.question : null
  return question ? <span className="agent-activity-list__question">{question}</span> : null
}

/**
 * Every agent waiting for you, then every agent at work, across projects. A line says who, what
 * it needs, where it is and for how long; one click on it goes there.
 */
export function AgentActivityList({
  summary,
  onSelect,
}: {
  summary: AgentActivitySummary
  onSelect: (item: AgentActivityReference) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const observations = useAgentWaitingSinceStore(state => state.observations)
  const nowMs = useMinuteClock(summary.waiting.length > 0)

  const renderRow = (item: AgentActivityReference, isWaiting: boolean): React.JSX.Element => {
    const place = `${item.projectName} / ${item.spaceName ?? t('sidebar.rootCanvas')}`
    const isBlocked = isWaiting && item.needsYouSinceMs === undefined
    const waited = isWaiting
      ? resolveWaitDuration(
          observations.get(item.nodeId)?.waitingSinceMs ?? item.needsYouSinceMs ?? null,
          nowMs,
        )
      : null
    // An unknown wait would only repeat the section's label.
    const waitedText = waited && waited.unit !== 'unknown' ? describeWaitDuration(t, waited) : null
    const status = t(isWaiting ? agentAttentionLabelKey(item) : 'agentActivity.working')
    const label = isWaiting
      ? waitedText
        ? t('agentActivity.waitingRow', { title: item.title, place, waited: waitedText, status })
        : t('agentActivity.attentionRow', { title: item.title, place, status })
      : t('agentActivity.workingRow', { title: item.title, place })
    return (
      <Button
        key={`${item.workspaceId}:${item.nodeId}`}
        variant="ghost"
        className="agent-activity-list__row"
        data-agent-activity-row=""
        data-testid={`app-header-agent-activity-row-${item.workspaceId}-${item.nodeId}`}
        aria-label={label}
        onClick={() => onSelect(item)}
      >
        <NodeKindIcon kind="agent" provider={item.provider} />
        <span className="agent-activity-list__title">{item.title}</span>
        <span className="agent-activity-list__trailing">
          {isWaiting ? waitedText : <AgentStatusMark state="working" sessionId={item.sessionId} />}
        </span>
        <span className="agent-activity-list__detail">
          {isBlocked ? <BlockedQuestion sessionId={item.sessionId} /> : null}
          <span className="agent-activity-list__place">
            {isWaiting ? (
              <>
                <span
                  className="agent-activity-list__need"
                  data-state={isBlocked ? 'waiting' : 'finished'}
                >
                  {status}
                </span>
                {' · '}
              </>
            ) : null}
            {place}
          </span>
        </span>
      </Button>
    )
  }

  const renderSection = (
    label: string,
    items: readonly AgentActivityReference[],
    isWaiting: boolean,
  ): React.JSX.Element | null =>
    items.length === 0 ? null : (
      <section
        role="group"
        aria-label={label}
        className="agent-activity-list__section"
        data-tone={isWaiting ? 'waiting' : 'working'}
      >
        <h3 className="agent-activity-list__label" aria-hidden="true">
          {label}
        </h3>
        {items.map(item => renderRow(item, isWaiting))}
      </section>
    )

  return (
    <div className="agent-activity-list__body" onKeyDown={moveRowFocus}>
      {renderSection(t('agentActivity.waiting'), summary.waiting, true)}
      {renderSection(t('agentActivity.working'), summary.working, false)}
    </div>
  )
}
