/**
 * A clipboard read takes milliseconds, but a browser that asks for permission can keep it open
 * until the user answers. Typing must not stop working meanwhile.
 */
const RESERVED_PLACE_LIMIT_MS = 2_000

type Deliver = () => void

export interface TerminalInputOrder {
  /** Delivers now, or behind every reserved place before it. */
  push: (deliver: Deliver) => void
  /**
   * Takes the place of input whose content arrives later. Call the result once: with the delivery,
   * or with nothing to give the place up.
   */
  reserve: () => (deliver?: Deliver) => void
  dispose: () => void
}

/**
 * User input reaches the PTY in the order of the gestures. A paste reads the clipboard
 * asynchronously, so without this `paste, Enter` runs the line before the pasted text is in it.
 */
export function createTerminalInputOrder(): TerminalInputOrder {
  type Place = { deliver: Deliver | null; limit?: number }
  const places: Place[] = []
  let isDisposed = false

  const deliverFilledPlaces = (): void => {
    try {
      while (places[0]?.deliver) {
        places.shift()?.deliver?.()
      }
    } finally {
      // A delivery that throws must not keep the input behind it: nothing else would release it.
      if (places[0]?.deliver) {
        deliverFilledPlaces()
      }
    }
  }

  const fill = (place: Place, deliver: Deliver): void => {
    window.clearTimeout(place.limit)
    place.deliver = deliver
    deliverFilledPlaces()
  }

  return {
    push: deliver => {
      if (places.length === 0) {
        deliver()
      } else {
        places.push({ deliver })
      }
    },
    reserve: () => {
      const place: Place = { deliver: null }
      place.limit = window.setTimeout(() => fill(place, () => undefined), RESERVED_PLACE_LIMIT_MS)
      places.push(place)
      return (deliver = () => undefined) => {
        if (isDisposed) {
          return
        }
        if (place.deliver) {
          // Past the limit its place is gone: it goes behind what was typed since.
          deliver()
        } else {
          fill(place, deliver)
        }
      }
    },
    dispose: () => {
      // The keys behind an unfinished paste go with it: Enter alone would run half a line.
      isDisposed = true
      places.forEach(place => window.clearTimeout(place.limit))
      places.length = 0
    },
  }
}
