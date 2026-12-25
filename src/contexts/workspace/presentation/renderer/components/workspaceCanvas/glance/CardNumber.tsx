import React, { type CSSProperties, type JSX } from 'react'

/** Seven rows of bits for every sign a card writes large, and how many of them are its width. */
const GLYPHS: Readonly<Record<string, { width: number; rows: readonly number[] }>> = {
  '0': { width: 5, rows: [14, 17, 17, 17, 17, 17, 14] },
  '1': { width: 5, rows: [4, 12, 4, 4, 4, 4, 14] },
  '2': { width: 5, rows: [14, 17, 1, 6, 8, 16, 31] },
  '3': { width: 5, rows: [30, 1, 1, 14, 1, 1, 30] },
  '4': { width: 5, rows: [2, 6, 10, 18, 31, 2, 2] },
  '5': { width: 5, rows: [31, 16, 30, 1, 1, 17, 14] },
  '6': { width: 5, rows: [6, 8, 16, 30, 17, 17, 14] },
  '7': { width: 5, rows: [31, 1, 2, 4, 4, 8, 8] },
  '8': { width: 5, rows: [14, 17, 17, 14, 17, 17, 14] },
  '9': { width: 5, rows: [14, 17, 17, 15, 1, 2, 12] },
  ':': { width: 1, rows: [0, 1, 1, 0, 1, 1, 0] },
  '.': { width: 1, rows: [0, 0, 0, 0, 0, 1, 1] },
}
const HEIGHT = 7
/** Every stroke is two dots wide, so signs stand this much further apart than their bits. */
const SPACING = 2

function drawRun(text: string): { width: number; d: string } {
  let x = 0
  let d = ''
  for (const sign of text) {
    const glyph = GLYPHS[sign]!
    glyph.rows.forEach((bits, y) => {
      for (let column = 0; column < glyph.width; column += 1) {
        if ((bits >> (glyph.width - 1 - column)) & 1) {
          d += `M${x + column} ${y}h2v1h-2z`
        }
      }
    })
    x += glyph.width + SPACING
  }
  return { width: Math.max(1, x - SPACING + 1), d }
}

/**
 * A number the way a card writes it: the digits as dots and the unit as text. It reads as the plain
 * text it was given. The style sheet knows how wide both are, to leave out a unit without room.
 */
export const CardNumber = React.memo(function CardNumber({ text }: { text: string }): JSX.Element {
  const parts = text.split(/([\d.:]*\d[\d.:]*)/u)
  const dots = parts.reduce((sum, part, index) => sum + (index % 2 ? drawRun(part).width : 0), 0)
  const letters = parts.reduce((sum, part, index) => sum + (index % 2 ? 0 : part.trim().length), 0)
  return (
    <span className="card-number" style={{ '--dots': dots, '--letters': letters } as CSSProperties}>
      {parts.map((part, index) => {
        if (index % 2 === 0) {
          // eslint-disable-next-line react/no-array-index-key
          return part ? <span key={index}>{part}</span> : null
        }
        const { width, d } = drawRun(part)
        return (
          // eslint-disable-next-line react/no-array-index-key
          <span key={index} className="card-number__digits">
            <span>{part}</span>
            <svg
              viewBox={`0 0 ${width} ${HEIGHT}`}
              shapeRendering="crispEdges"
              aria-hidden="true"
              focusable="false"
            >
              <path d={d} />
            </svg>
          </span>
        )
      })}
    </span>
  )
})
