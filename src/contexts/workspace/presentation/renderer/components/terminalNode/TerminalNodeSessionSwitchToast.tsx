import { useEffect, useState, type JSX } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { CheckIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { AgentSessionSummary } from '@shared/contracts/dto'
import type { AgentSessionSwitchedEvent } from './TerminalNodeAgentSessionActions'
import { toAgentSessionDisplaySummary } from './agentSessionDisplay'

/** How long the confirmation stays when nobody touches it. */
const SESSION_SWITCH_TOAST_MS = 8000

/**
 * Confirms a session switch inside the window and offers to switch back. Switching is not
 * confirmed up front (it is undoable); only a switch into another directory asks first.
 */
export function TerminalNodeSessionSwitchToast({
  event,
  onUndo,
  onDismiss,
}: {
  event: AgentSessionSwitchedEvent
  onUndo: (summary: AgentSessionSummary) => Promise<void>
  onDismiss: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [isUndoing, setIsUndoing] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const title = toAgentSessionDisplaySummary(event.target).title

  useEffect(() => {
    if (isUndoing || failure) {
      return undefined
    }

    const timer = window.setTimeout(onDismiss, SESSION_SWITCH_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [failure, isUndoing, onDismiss])

  const previous = event.previous

  return (
    <div
      className="terminal-node__session-switch-toast nodrag"
      role="status"
      data-testid="terminal-node-session-switch-toast"
    >
      <CheckIcon className="terminal-node__session-switch-toast-icon" />
      <span className="terminal-node__session-switch-toast-text">
        {failure
          ? t('terminalNodeHeader.sessionSwitchFailed', { message: failure })
          : t('terminalNodeHeader.sessionSwitched', { title })}
      </span>
      {previous ? (
        <Button
          variant="ghost"
          size="sm"
          className="terminal-node__session-switch-toast-action"
          data-testid="terminal-node-session-switch-undo"
          loading={isUndoing}
          onClick={() => {
            setIsUndoing(true)
            setFailure(null)
            void onUndo(previous).then(onDismiss, (error: unknown) => {
              setIsUndoing(false)
              setFailure(error instanceof Error ? error.message : String(error))
            })
          }}
        >
          {t('terminalNodeHeader.sessionSwitchUndo')}
        </Button>
      ) : null}
    </div>
  )
}
