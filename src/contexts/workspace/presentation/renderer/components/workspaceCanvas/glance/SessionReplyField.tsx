import {
  useEffect,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { AgentProviderMark } from '@app/renderer/components/AgentProviderMark'
import { Button } from '@app/renderer/components/ui/Button'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { ArrowRightIcon, CheckIcon, PauseIcon } from '@app/renderer/components/ui/pixelIcons'
import type { TerminalNodeData } from '../../../types'
import { agentAttentionLabelKey } from '../../../utils/agentAttentionLabel'
import { resolveAgentPresentation } from '../../../utils/agentPresentation'
import { openAgentWindow } from './openAgentWindow'
import {
  canReplyInPlace,
  EMPTY_REPLY,
  isReplySending,
  selectReplyRecipients,
  type ReplyDelivery,
} from './sessionReply'
import { dispatchReply, sendReply, useSessionReplyStore } from './sessionReplyStore'

export interface ReplyTarget {
  nodeId: string
  title: string
  data: TerminalNodeData
}

export interface SessionReplyFieldProps {
  /** One agent, or every selected one. */
  targets: readonly ReplyTarget[]
  autoFocus?: boolean
  /** After Escape, or once everyone has the message. */
  onDone?: () => void
}

/** The canvas under the field pans, drags and flies to windows; typing here must not. */
const keepFromCanvas = (event: SyntheticEvent): void => event.stopPropagation()

const isWaiting = ({ data }: ReplyTarget): boolean =>
  resolveAgentPresentation(data).status === 'waiting'

/** Its dialog, not its prompt, would get what you type while it waits. */
const canReceive = (target: ReplyTarget): boolean =>
  canReplyInPlace(target.data) && !isWaiting(target)

function WorkingMark(): JSX.Element {
  return (
    <span className="session-reply__mark" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  )
}

function OpenWindowButton({ target }: { target: ReplyTarget }): JSX.Element {
  const { t } = useTranslation()
  return (
    <Button
      variant="ghost"
      size="sm"
      className="session-reply__open"
      aria-label={`${t('agentReply.openWindow')}: ${target.title}`}
      onClick={() => openAgentWindow(target.nodeId)}
    >
      {t('agentReply.openWindow')}
    </Button>
  )
}

function DeliveryNote({
  target,
  delivery,
}: {
  target: ReplyTarget
  delivery: ReplyDelivery
}): JSX.Element {
  const { t } = useTranslation()
  if (delivery.status === 'failed') {
    return (
      <>
        <span className="session-reply__text">{t(`agentReply.failed.${delivery.failure}`)}</span>
        <OpenWindowButton target={target} />
      </>
    )
  }
  return (
    <span className="session-reply__text">
      {delivery.status === 'sending' ? <WorkingMark /> : <CheckIcon size={12} />}
      {t(`agentReply.${delivery.status}`)}
    </span>
  )
}

/** One of several agents: who it is, and whether it has the message. */
function TargetRow({
  target,
  delivery,
}: {
  target: ReplyTarget
  delivery: ReplyDelivery | undefined
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <li className="session-reply__target" data-testid={`session-reply-target-${target.nodeId}`}>
      {target.data.agent ? <AgentProviderMark provider={target.data.agent.provider} /> : null}
      <span className="session-reply__title">{target.title}</span>
      {delivery ? (
        <DeliveryNote target={target} delivery={delivery} />
      ) : isWaiting(target) ? (
        <>
          <span className="session-reply__text session-reply__text--waiting">
            <PauseIcon size={12} />
            {t(agentAttentionLabelKey(resolveAgentPresentation(target.data).observation ?? {}))}
          </span>
          <OpenWindowButton target={target} />
        </>
      ) : canReceive(target) ? null : (
        <>
          <span className="session-reply__text">{t('agentReply.windowOnly')}</span>
          <OpenWindowButton target={target} />
        </>
      )}
    </li>
  )
}

/**
 * Says something to an agent without opening its window, or to several at once. Enter sends,
 * Shift+Enter breaks the line, Escape leaves; what was typed stays until it has arrived.
 */
export function SessionReplyField({
  targets,
  autoFocus = false,
  onDone,
}: SessionReplyFieldProps): JSX.Element {
  const { t } = useTranslation()
  // Fixed while the field is there, so a text does not leave it with an agent that ends.
  const [key] = useState(() => targets.map(target => target.nodeId).join(' '))
  const reply = useSessionReplyStore(store => store.replies[key]) ?? EMPTY_REPLY
  const rootRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const single = targets.length === 1 ? targets[0] : null
  const recipients = targets.filter(canReceive)
  /** Who gets the text on Enter. */
  const nodeIds = selectReplyRecipients(
    reply,
    targets.map(target => ({ nodeId: target.nodeId, canReceive: canReceive(target) })),
  )

  useEffect(() => {
    if (!autoFocus) {
      return undefined
    }
    // A popover is hidden, and takes no focus, until it has found its place.
    const frame = requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    return () => cancelAnimationFrame(frame)
  }, [autoFocus])

  const send = (): void => {
    if (nodeIds.length > 0) {
      void sendReply(key, nodeIds).then(isDone => {
        // Not once this one has gone: another may be open in its place.
        if (isDone && rootRef.current) {
          onDone?.()
        }
      })
    }
  }

  const edit = (text: string): void => {
    // Whoever is left has the last message, also when one that refused it has ended: a new one starts.
    if (targets.every(({ nodeId }) => reply.deliveries[nodeId]?.status === 'delivered')) {
      dispatchReply(key, { type: 'edit', text: '' })
    }
    dispatchReply(key, { type: 'edit', text })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.currentTarget.blur()
      onDone?.()
    }
  }

  const blockedReason = single
    ? (resolveAgentPresentation(single.data).observation?.blockedReason ?? 'other')
    : 'other'
  const singleDelivery = single ? reply.deliveries[single.nodeId] : undefined
  const placeholder = !single
    ? t('agentReply.placeholderMany', { count: recipients.length })
    : t(
        resolveAgentPresentation(single.data).status === 'running'
          ? 'agentReply.placeholderWorking'
          : 'agentReply.placeholder',
      )

  return (
    <div
      ref={rootRef}
      className="session-reply nodrag nopan nowheel"
      data-testid="session-reply"
      onPointerDown={keepFromCanvas}
      onMouseDown={keepFromCanvas}
      onClick={keepFromCanvas}
      onDoubleClick={keepFromCanvas}
      onContextMenu={keepFromCanvas}
    >
      {/* A draft stays in sight when its agent starts to wait: it just cannot leave. */}
      {recipients.length > 0 || reply.text !== '' ? (
        <div className="session-reply__field">
          <textarea
            ref={inputRef}
            className="session-reply__input"
            data-testid="session-reply-input"
            rows={1}
            value={reply.text}
            readOnly={isReplySending(reply)}
            placeholder={placeholder}
            aria-label={
              single
                ? t('agentReply.label', { title: single.title })
                : t('agentReply.labelMany', { count: recipients.length })
            }
            onChange={event => edit(event.target.value)}
            onKeyDown={handleKeyDown}
          />
          <IconButton
            size="xs"
            label={t('agentReply.send')}
            className="session-reply__send"
            data-testid="session-reply-send"
            disabled={nodeIds.length === 0}
            onClick={() => {
              // While the message travels the button is off, and would drop the keyboard.
              inputRef.current?.focus({ preventScroll: true })
              send()
            }}
          >
            <ArrowRightIcon size={12} />
          </IconButton>
        </div>
      ) : null}
      {single ? (
        <div className="session-reply__note" role="status">
          {singleDelivery ? (
            <DeliveryNote target={single} delivery={singleDelivery} />
          ) : recipients.length === 0 ? (
            <>
              <span className="session-reply__text">
                {t(`agentReply.waiting.${blockedReason}`)}
              </span>
              <OpenWindowButton target={single} />
            </>
          ) : null}
        </div>
      ) : (
        <ul className="session-reply__targets">
          {targets.map(target => (
            <TargetRow
              key={target.nodeId}
              target={target}
              delivery={reply.deliveries[target.nodeId]}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
