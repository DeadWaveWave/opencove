import React from 'react'
import { CheckIcon, PauseIcon } from '@app/renderer/components/ui/pixelIcons'
import { classNames } from './classNames'

/** Color roles, not states: callers map standby, exited and stopped to neutral. */
export type StatusPillTone = 'working' | 'waiting' | 'finished' | 'neutral' | 'failed'

export interface StatusPillProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone: StatusPillTone
  children: React.ReactNode
}

/** The only place status colors appear as text: a mark and the word that says what it means. */
export function StatusPill({
  tone,
  className,
  children,
  ...spanProps
}: StatusPillProps): React.JSX.Element {
  return (
    <span
      {...spanProps}
      data-cove-part="status-pill"
      data-tone={tone}
      className={classNames('cove-status-pill', className)}
    >
      {tone === 'working' ? (
        <span className="cove-status-pill__dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      ) : null}
      {tone === 'waiting' ? <PauseIcon size={12} aria-hidden="true" /> : null}
      {tone === 'finished' ? <CheckIcon size={12} aria-hidden="true" /> : null}
      {children}
    </span>
  )
}
