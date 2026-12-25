import { useMemo, type CSSProperties, type JSX } from 'react'
import { SHORTENED_PATH } from '../../terminalNode/terminalScreenText'
import type { SessionGlance } from './agentGlance'
import { keepWordsWhole, longestWordCells, type GlanceLine } from './glanceText'
import {
  drawPageTexture,
  drawScreenTexture,
  dropSilentEnd,
  readScreenTone,
  type ScreenTexture,
} from './screenTexture'

/** The largest card writes this many of its last lines; every other one only the newest. */
const WRITTEN_LINES = 3
/** Any card with room for text has room for a word this long. */
const ALWAYS_FITS = 12

function Texture({ texture }: { texture: ScreenTexture }): JSX.Element {
  const { columns, rows, strokes } = texture
  return (
    <svg
      className="glance-card__texture"
      viewBox={`0 0 ${columns} ${rows}`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      aria-hidden="true"
      focusable="false"
      style={{ '--columns': columns, '--rows': rows } as CSSProperties}
    >
      {strokes.map(({ tone, age, d }) => (
        <path key={`${tone} ${age}`} data-tone={tone} data-age={age} d={d} />
      ))}
    </svg>
  )
}

/** The start of a document as bars, where its words are too small to read. */
export function PageOutline({ lines }: { lines: readonly GlanceLine[] }): JSX.Element {
  const texture = useMemo(() => drawPageTexture(lines), [lines])
  return (
    <div className="glance-card__outline">
      <Texture texture={texture} />
    </div>
  )
}

/**
 * One line in whole words. It breaks at spaces only, and a word that is wider than the card is left
 * out rather than torn.
 */
function WrittenLine({ line }: { line: string }): JSX.Element {
  // The name of a file says enough; the way to it was shortened already.
  const words = line.replaceAll(SHORTENED_PATH, '').trim().split(/\s+/u)
  return (
    <div data-tone={readScreenTone(line)}>
      <p>
        {words.map((word, index) => {
          const cells = longestWordCells(word)
          const text = `${index > 0 ? ' ' : ''}${keepWordsWhole(word)}`
          return cells > ALWAYS_FITS ? (
            // eslint-disable-next-line react/no-array-index-key
            <span key={index} style={{ '--cells': cells } as CSSProperties}>
              {text}
            </span>
          ) : (
            text
          )
        })}
      </p>
    </div>
  )
}

/**
 * The end of a screen: its newest line in words, and what came before as a texture. A full-screen
 * program is a texture from its top.
 */
export function ScreenLines({
  lines,
  isFullScreen,
}: Pick<SessionGlance, 'lines' | 'isFullScreen'>): JSX.Element | null {
  const shown = useMemo(() => (isFullScreen ? lines : dropSilentEnd(lines)), [isFullScreen, lines])
  const texture = useMemo(() => drawScreenTexture(shown, { isFullScreen }), [isFullScreen, shown])
  if (shown.length === 0) {
    return null
  }
  return (
    <div className="glance-card__body">
      <div className="glance-card__screen" data-full-screen={isFullScreen || undefined}>
        {isFullScreen
          ? null
          : shown
              .slice(-WRITTEN_LINES)
              .toReversed()
              .map((line, index) => (
                // Lines scroll: the same place shows the next text.
                // eslint-disable-next-line react/no-array-index-key
                <WrittenLine key={index} line={line} />
              ))}
        <div className="glance-card__past">
          <Texture texture={texture} />
        </div>
      </div>
    </div>
  )
}
