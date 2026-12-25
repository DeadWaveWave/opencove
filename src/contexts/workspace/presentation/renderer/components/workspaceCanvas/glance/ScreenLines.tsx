import { useMemo, type JSX } from 'react'
import { SHORTENED_PATH } from '../../terminalNode/terminalScreenText'
import type { SessionGlance } from './agentGlance'
import { dropSilentEnd, readScreenTone } from './screenTone'

/** The newest line of a screen, for an agent whose screen tells nothing else. */
export function NewestLine({
  lines,
  isFullScreen,
}: Pick<SessionGlance, 'lines' | 'isFullScreen'>): JSX.Element | null {
  const newest = useMemo(
    () => (isFullScreen ? undefined : dropSilentEnd(lines).at(-1)),
    [isFullScreen, lines],
  )
  // The name of a file says enough; the way to it was shortened already.
  return newest === undefined ? null : (
    <p className="glance-card__written">{newest.replaceAll(SHORTENED_PATH, '').trim()}</p>
  )
}

/** What a terminal shows, as text: the end of its output, or the top of a full-screen program. */
export function ScreenText({
  lines,
  isFullScreen,
}: Pick<SessionGlance, 'lines' | 'isFullScreen'>): JSX.Element | null {
  const shown = useMemo(() => (isFullScreen ? lines : dropSilentEnd(lines)), [isFullScreen, lines])
  if (shown.length === 0) {
    return null
  }
  return (
    <div className="glance-card__screen" data-full-screen={isFullScreen || undefined}>
      <div className="glance-card__output">
        {shown.map((line, index) => (
          // Lines scroll: the same place shows the next text.
          // eslint-disable-next-line react/no-array-index-key
          <p key={index} data-tone={readScreenTone(line)}>
            {line}
          </p>
        ))}
      </div>
    </div>
  )
}
