import { useSyncExternalStore, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import type { SessionGlance } from './agentGlance'
import { formatClock } from './glanceText'

const listeners = new Set<() => void>()
let timer: number | undefined

/** One clock for every card; it runs only while a time is on screen. */
function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  timer ??= window.setInterval(() => {
    if (document.visibilityState !== 'hidden') {
      listeners.forEach(notify => notify())
    }
  }, 1000)
  return () => {
    listeners.delete(onChange)
    if (listeners.size === 0) {
      window.clearInterval(timer)
      timer = undefined
    }
  }
}

const never = () => () => undefined

/**
 * How long a session has been in its state. A running turn counts seconds; a wait or an end counts
 * minutes, and says nothing in its first one. Only this text renders as time passes.
 */
export function SessionElapsed({
  state,
  since,
}: {
  state: SessionGlance['state']
  since: number | null
}): JSX.Element | null {
  const { t } = useTranslation()
  const working = state === 'working'
  const unit = working ? 1000 : 60_000
  // The number on screen: it changes when its own second or minute is over, not the clock's.
  const elapsed = useSyncExternalStore(since === null ? never : subscribe, () =>
    since === null ? 0 : Math.floor((Date.now() - since) / unit),
  )
  if (since === null || (!working && elapsed < 1)) {
    return null
  }
  const text = working
    ? formatClock(elapsed * unit)
    : elapsed < 60
      ? t('glance.minutes', { count: elapsed })
      : elapsed < 60 * 24
        ? t('glance.hours', { count: Math.floor(elapsed / 60) })
        : t('glance.days', { count: Math.floor(elapsed / (60 * 24)) })
  return <time className="glance-card__elapsed">{text}</time>
}
