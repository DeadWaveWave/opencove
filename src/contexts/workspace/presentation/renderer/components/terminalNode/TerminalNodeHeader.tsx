import { agentAttentionLabelKey } from '../../utils/agentAttentionLabel'
import { useCallback, useState, type JSX, type PointerEvent } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import { CopyIcon } from '@app/renderer/components/ui/pixelIcons'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import type { AgentRuntimeStatus, WorkspaceNodeKind } from '../../types'
import type { LabelColor } from '@shared/types/labelColor'
import {
  TerminalNodeAgentSessionActions,
  type AgentSessionSwitchedEvent,
} from './TerminalNodeAgentSessionActions'
import { StatusPill } from '@app/renderer/components/ui/StatusPill'
import { getStatusPillTone } from './status'
import { InlineNodeTitleEditor } from '../shared/InlineNodeTitleEditor'
import { NodeKindIcon } from '../shared/NodeKindIcon'
import { WindowHeader } from '../shared/WindowHeader'

interface TerminalNodeHeaderProps {
  title: string
  fixedTitlePrefix?: string | null
  kind: WorkspaceNodeKind
  agentProvider?: AgentProvider | null
  status: AgentRuntimeStatus | null
  blockedReason?: import('@shared/contracts/dto/agentRunState').AgentRunSnapshot['blockedReason']
  agentStateDegraded?: boolean
  labelColor?: LabelColor | null
  agentExecutionDirectory?: string | null
  agentResumeSessionId?: string | null
  agentResumeSessionIdVerified?: boolean
  directoryMismatch?: { executionDirectory: string; expectedDirectory: string } | null
  onHeaderPointerDownCapture?: (event: PointerEvent<HTMLElement>) => void
  onTitleCommit?: (title: string) => void
  onClose: () => void
  onCopyLastMessage?: () => Promise<void>
  onReloadSession?: () => Promise<void>
  onListSessions?: (limit?: number) => Promise<AgentSessionSummary[]>
  onSwitchSession?: (summary: AgentSessionSummary) => Promise<void>
  onSessionSwitched?: (event: AgentSessionSwitchedEvent) => void
}

export function TerminalNodeHeader({
  title,
  fixedTitlePrefix = null,
  kind,
  agentProvider = null,
  status,
  blockedReason,
  agentStateDegraded = false,
  labelColor,
  agentExecutionDirectory,
  agentResumeSessionId,
  agentResumeSessionIdVerified = false,
  directoryMismatch,
  onHeaderPointerDownCapture,
  onTitleCommit,
  onClose,
  onCopyLastMessage,
  onReloadSession,
  onListSessions,
  onSwitchSession,
  onSessionSwitched,
}: TerminalNodeHeaderProps): JSX.Element {
  const { t } = useTranslation()
  const [isCopyingLastMessage, setIsCopyingLastMessage] = useState(false)

  const isTitleEditable =
    (kind === 'terminal' || kind === 'agent') && typeof onTitleCommit === 'function'
  const isAgentNode = kind === 'agent'
  const editableTitle = extractEditableTitle(title, fixedTitlePrefix)
  const shouldRenderCopyLastMessageButton =
    isAgentNode &&
    (status === 'standby' || status === 'running') &&
    typeof onCopyLastMessage === 'function'
  const isCopyLastMessageDisabled = isCopyingLastMessage || status !== 'standby'

  const commitTitleEdit = useCallback(
    (nextEditableTitle: string) => {
      if (!isTitleEditable) {
        return
      }

      const normalizedTitle = nextEditableTitle.trim()
      const nextTitle =
        fixedTitlePrefix && normalizedTitle.length > 0
          ? combineEditableTitle(normalizedTitle, fixedTitlePrefix)
          : normalizedTitle
      onTitleCommit?.(nextTitle)
    },
    [fixedTitlePrefix, isTitleEditable, onTitleCommit],
  )

  const statusLabel = (() => {
    switch (status) {
      case null:
        return t('agentRuntime.observing')
      case 'standby':
        return t('agentRuntime.standby')
      case 'waiting':
        return t(agentAttentionLabelKey({ blockedReason }))
      case 'exited':
        return t('agentRuntime.exited')
      case 'failed':
        return t('agentRuntime.failed')
      case 'stopped':
        return t('agentRuntime.stopped')
      case 'restoring':
        return t('agentRuntime.restoring')
      case 'running':
        return t('agentRuntime.working')
    }
  })()

  return (
    <WindowHeader
      className="terminal-node__header"
      kind={isAgentNode ? 'ai' : 'shell'}
      labelColor={labelColor}
      onPointerDownCapture={onHeaderPointerDownCapture}
      icon={<NodeKindIcon kind={isAgentNode ? 'agent' : kind} provider={agentProvider} />}
      title={
        isTitleEditable ? (
          <InlineNodeTitleEditor
            value={editableTitle}
            placeholder={t('terminalNode.untitledTitle')}
            ariaLabel={t('terminalNode.titleInputLabel')}
            classNamePrefix="terminal-node"
            displayTestId="terminal-node-title-display"
            inputTestId="terminal-node-inline-title-input"
            prefix={fixedTitlePrefix}
            onCommit={commitTitleEdit}
          />
        ) : (
          <span className="terminal-node__title" data-cove-part="window-title">
            {title}
          </span>
        )
      }
      status={
        directoryMismatch || isAgentNode ? (
          <div className="terminal-node__header-badges nodrag">
            {directoryMismatch ? (
              <span
                className="terminal-node__badge terminal-node__badge--warning"
                title={t('terminalNodeHeader.directoryMismatchTitle', {
                  executionDirectory: directoryMismatch.executionDirectory,
                  expectedDirectory: directoryMismatch.expectedDirectory,
                })}
              >
                {t('terminalNodeHeader.directoryMismatch')}
              </span>
            ) : null}
            {isAgentNode ? (
              <>
                {agentStateDegraded ? (
                  <span
                    className="terminal-node__badge terminal-node__badge--warning"
                    data-testid="agent-hook-degraded"
                    title={t('agentRuntime.hookDegradedDetail')}
                  >
                    {t('agentRuntime.hookDegraded')}
                  </span>
                ) : null}
                <StatusPill tone={getStatusPillTone(status)} className="terminal-node__status">
                  {statusLabel}
                </StatusPill>
              </>
            ) : null}
          </div>
        ) : null
      }
      dragSurfaceTestId="terminal-node-header-drag-surface"
      actions={
        <>
          {isAgentNode ? (
            <TerminalNodeAgentSessionActions
              status={status}
              currentDirectory={agentExecutionDirectory ?? null}
              currentResumeSessionId={agentResumeSessionId ?? null}
              currentResumeSessionIdVerified={agentResumeSessionIdVerified}
              onReloadSession={onReloadSession}
              onListSessions={onListSessions}
              onSwitchSession={onSwitchSession}
              onSessionSwitched={onSessionSwitched}
            />
          ) : null}

          {shouldRenderCopyLastMessageButton ? (
            <button
              type="button"
              className="terminal-node__action terminal-node__action--icon nodrag"
              data-testid="terminal-node-copy-last-message"
              aria-label={t('terminalNodeHeader.copyLastMessage')}
              title={
                isCopyingLastMessage
                  ? t('terminalNodeHeader.copyingLastMessage')
                  : t('terminalNodeHeader.copyLastMessage')
              }
              disabled={isCopyLastMessageDisabled}
              onClick={async event => {
                event.stopPropagation()
                if (isCopyLastMessageDisabled || !onCopyLastMessage) {
                  return
                }

                setIsCopyingLastMessage(true)

                try {
                  await onCopyLastMessage()
                } finally {
                  setIsCopyingLastMessage(false)
                }
              }}
            >
              {isCopyingLastMessage ? (
                <PixelSpinner className="terminal-node__action-icon" />
              ) : (
                <CopyIcon className="terminal-node__action-icon" />
              )}
            </button>
          ) : null}
        </>
      }
      close={{
        label: t('canvasCollapse.closeWindow'),
        className: 'terminal-node__close',
        onClose,
      }}
    />
  )
}

function extractEditableTitle(title: string, fixedTitlePrefix: string | null): string {
  if (fixedTitlePrefix && title.startsWith(fixedTitlePrefix)) {
    return title.slice(fixedTitlePrefix.length)
  }

  if (fixedTitlePrefix && title.trim() === fixedTitlePrefix.trim()) {
    return ''
  }

  return title
}

function combineEditableTitle(title: string, fixedTitlePrefix: string | null): string {
  return fixedTitlePrefix ? `${fixedTitlePrefix}${title}` : title
}
