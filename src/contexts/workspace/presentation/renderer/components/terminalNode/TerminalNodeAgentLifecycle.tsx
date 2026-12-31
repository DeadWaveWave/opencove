import { useState, type JSX } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { CopyIcon, PowerIcon, WarningIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import { copyTextToClipboard } from './inputBridge'

/** Errors longer than this, or on more than one line, start folded to their first lines. */
const FOLDED_ERROR_LENGTH = 160

/**
 * What became of the agent. An agent window's error is always a launch's (a start, a relaunch or a
 * revive); an agent that stops on its own ends without one. `not_reloaded`: the launch was refused
 * before the session ended, so the agent runs on. `unconfirmed`: a request got no answer.
 */
export type AgentErrorOutcome = 'not_started' | 'not_reloaded' | 'unconfirmed'

const OUTCOME_TITLES: Record<AgentErrorOutcome, string> = {
  not_started: 'terminalNode.agentStartFailedTitle',
  not_reloaded: 'terminalNode.agentNotReloadedTitle',
  unconfirmed: 'terminalNode.agentUnconfirmedTitle',
}

/**
 * An agent that failed says so in words and offers the way back: what happened in one line, the
 * error itself (folded when long), and Retry next to it. It replaces the bare red error line.
 */
export function TerminalNodeAgentErrorNotice({
  message,
  outcome = 'not_started',
  onRetry,
}: {
  message: string
  outcome?: AgentErrorOutcome
  onRetry?: () => Promise<void>
}): JSX.Element {
  const { t } = useTranslation()
  const isLong = message.length > FOLDED_ERROR_LENGTH || message.includes('\n')
  const [isExpanded, setIsExpanded] = useState(false)
  const [isRetrying, setIsRetrying] = useState(false)
  const [copied, setCopied] = useState(false)

  return (
    <div
      className="terminal-node__error terminal-node__agent-error"
      data-testid="terminal-node-agent-error"
    >
      <div className="terminal-node__agent-error-head">
        <WarningIcon className="terminal-node__agent-error-icon" aria-hidden="true" />
        <strong className="terminal-node__agent-error-title">{t(OUTCOME_TITLES[outcome])}</strong>
      </div>
      <p
        className="terminal-node__agent-error-message"
        data-folded={isLong && !isExpanded ? 'true' : undefined}
      >
        {message}
      </p>
      {outcome === 'not_reloaded' ? (
        <p className="terminal-node__agent-error-message">{t('terminalNode.agentSessionGoesOn')}</p>
      ) : null}
      <div className="terminal-node__agent-error-actions">
        {onRetry ? (
          <Button
            variant="primary"
            size="sm"
            className="nodrag"
            data-testid="terminal-node-agent-error-retry"
            loading={isRetrying}
            onClick={() => {
              setIsRetrying(true)
              // The relaunch reports its own failure on the window.
              void onRetry()
                .catch(() => undefined)
                .finally(() => setIsRetrying(false))
            }}
          >
            {t('terminalNode.retryStart')}
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="nodrag"
          data-testid="terminal-node-agent-error-copy"
          onClick={() => {
            void copyTextToClipboard(message).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }}
        >
          <CopyIcon aria-hidden="true" />
          {copied ? t('terminalNode.errorCopied') : t('terminalNode.copyError')}
        </Button>
        {isLong ? (
          <Button
            variant="ghost"
            size="sm"
            className="nodrag"
            onClick={() => setIsExpanded(value => !value)}
          >
            {isExpanded ? t('terminalNode.hideErrorDetails') : t('terminalNode.showErrorDetails')}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

/**
 * The end of an agent session, at the bottom of the window: the transcript above stays readable,
 * and the way on is one click. Continue resumes the same conversation when the provider can.
 */
export function TerminalNodeAgentEndedBar({
  onContinue,
  onNewSession,
}: {
  /** Resumes the ended session; absent when there is no session to resume. */
  onContinue?: () => Promise<void>
  /** Opens a new session beside this window, the secondary way on. */
  onNewSession?: () => Promise<void>
}): JSX.Element {
  const { t } = useTranslation()
  const [isContinuing, setIsContinuing] = useState(false)
  const [isStartingNew, setIsStartingNew] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <div
      className="terminal-node__agent-ended nodrag"
      role="status"
      data-testid="terminal-node-agent-ended"
    >
      <PowerIcon className="terminal-node__agent-ended-icon" aria-hidden="true" />
      <span className="terminal-node__agent-ended-text">
        {failure ?? t('terminalNode.agentSessionEnded')}
      </span>
      {onNewSession ? (
        <Button
          variant={onContinue ? 'ghost' : 'primary'}
          size="sm"
          data-testid="terminal-node-agent-new-session"
          loading={isStartingNew}
          onClick={() => {
            setIsStartingNew(true)
            setFailure(null)
            void onNewSession().then(
              () => setIsStartingNew(false),
              (error: unknown) => {
                setIsStartingNew(false)
                setFailure(toErrorMessage(error))
              },
            )
          }}
        >
          {t('terminalNode.newSessionBeside')}
        </Button>
      ) : null}
      {onContinue ? (
        <Button
          variant="primary"
          size="sm"
          data-testid="terminal-node-agent-continue"
          loading={isContinuing}
          onClick={() => {
            setIsContinuing(true)
            setFailure(null)
            void onContinue().then(
              () => setIsContinuing(false),
              (error: unknown) => {
                setIsContinuing(false)
                setFailure(toErrorMessage(error))
              },
            )
          }}
        >
          {t('terminalNode.continueSession')}
        </Button>
      ) : null}
    </div>
  )
}
