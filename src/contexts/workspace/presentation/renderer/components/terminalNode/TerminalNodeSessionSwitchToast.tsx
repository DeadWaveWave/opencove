import { useEffect, useRef, useState, type JSX } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { CheckIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { toFailureMessage } from '@app/renderer/shell/utils/format'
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
  const [failure, setFailure] = useState<string | null>(event.failure ?? null)
  const title = toAgentSessionDisplaySummary(event.target).title
  // The timer belongs to the toast, not to the parent's render: a new dismiss callback each
  // render must not restart it.
  const onDismissRef = useRef(onDismiss)
  onDismissRef.current = onDismiss

  useEffect(() => {
    if (isUndoing) {
      return undefined
    }

    const timer = window.setTimeout(() => onDismissRef.current(), SESSION_SWITCH_TOAST_MS)
    return () => window.clearTimeout(timer)
  }, [failure, isUndoing])

  // A failed switch left the window where it was: there is nothing to switch back to.
  const previous = event.failure ? null : event.previous

  return (
    <div
      className="terminal-node__session-switch-toast nodrag"
      role={failure ? 'alert' : 'status'}
      data-testid="terminal-node-session-switch-toast"
    >
      {failure ? null : <CheckIcon className="terminal-node__session-switch-toast-icon" />}
      <span className="terminal-node__session-switch-toast-text">
        {failure ?? t('terminalNodeHeader.sessionSwitched', { title })}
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
              setFailure(
                toFailureMessage(error, message =>
                  t('terminalNodeHeader.sessionSwitchFailed', { message }),
                ),
              )
            })
          }}
        >
          {t('terminalNodeHeader.sessionSwitchUndo')}
        </Button>
      ) : null}
    </div>
  )
}
