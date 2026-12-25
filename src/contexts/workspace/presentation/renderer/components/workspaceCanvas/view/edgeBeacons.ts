/** At most this many waiting windows get their own beacon; the rest fold into "+N". They lie over
    what you are reading, and the header lists everyone who waits. */
export const EDGE_BEACON_LIMIT = 3

/** The room a beacon may take, in canvas screen px; a short title takes less of it. */
export const EDGE_BEACON_SIZE = { width: 240, height: 28 }
const EDGE_MARGIN = 12
/** Between two beacons, and between a beacon and what floats over the canvas. */
const BEACON_GAP = 6

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export interface EdgeBeaconWindow {
  id: string
  title: string
  /** The window's frame in canvas screen px. */
  rect: ScreenRect
}

export type EdgeBeaconSide = 'top' | 'right' | 'bottom' | 'left'

interface Placement {
  /** The centre of the beacon's room in canvas screen px. */
  x: number
  y: number
  side: EdgeBeaconSide
}

export interface EdgeBeacon extends Placement {
  id: string
  title: string
}

function roomAround({ x, y }: Placement): ScreenRect {
  const { width, height } = EDGE_BEACON_SIZE
  return { x: x - width / 2, y: y - height / 2, width, height }
}

function tooClose(left: ScreenRect, right: ScreenRect): boolean {
  return (
    left.x < right.x + right.width + BEACON_GAP &&
    right.x < left.x + left.width + BEACON_GAP &&
    left.y < right.y + right.height + BEACON_GAP &&
    right.y < left.y + left.height + BEACON_GAP
  )
}

/**
 * Beacons for waiting windows that are entirely out of view (Tide EdgeBeacon): each sits where the
 * line from the view's centre to the window meets the edge, nearest first. One that would cover
 * another, or a control floating over the canvas, moves along the edge, or inwards from the top
 * and the bottom, and folds into "+N" when there is no room.
 * Derived from state and viewport only; nothing is stored.
 */
export function resolveEdgeBeacons(
  windows: readonly EdgeBeaconWindow[],
  viewport: { width: number; height: number },
  occupied: readonly ScreenRect[] = [],
): {
  beacons: EdgeBeacon[]
  overflow: (Placement & { count: number; ids: string[] }) | null
} {
  const cx = viewport.width / 2
  const cy = viewport.height / 2
  const halfWidth = Math.max(0, cx - EDGE_MARGIN - EDGE_BEACON_SIZE.width / 2)
  const halfHeight = Math.max(0, cy - EDGE_MARGIN - EDGE_BEACON_SIZE.height / 2)
  const offscreen = windows
    .filter(
      ({ rect }) =>
        rect.x + rect.width <= 0 ||
        rect.y + rect.height <= 0 ||
        rect.x >= viewport.width ||
        rect.y >= viewport.height,
    )
    .map(window => {
      const dx = window.rect.x + window.rect.width / 2 - cx
      const dy = window.rect.y + window.rect.height / 2 - cy
      return { window, dx, dy, distance: Math.hypot(dx, dy) }
    })
    .sort((left, right) => left.distance - right.distance)

  const taken = [...occupied]
  const place = (dx: number, dy: number): Placement | null => {
    const alongX = dx === 0 ? Infinity : halfWidth / Math.abs(dx)
    const alongY = dy === 0 ? Infinity : halfHeight / Math.abs(dy)
    const t = Math.min(alongX, alongY)
    const side: EdgeBeaconSide =
      alongX <= alongY ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'bottom' : 'top'
    const x = cx + dx * t
    const y = cy + dy * t
    const step = EDGE_BEACON_SIZE.height + BEACON_GAP
    const reach = Math.floor((2 * halfHeight) / step)
    for (let index = 0; index <= 2 * reach; index += 1) {
      const distance = Math.ceil(index / 2) * step
      const candidate = { x, y: y + (index % 2 === 0 ? distance : -distance), side }
      const inside = Math.abs(candidate.y - cy) <= halfHeight + 0.5
      const room = roomAround(candidate)
      if (inside && !taken.some(rect => tooClose(room, rect))) {
        taken.push(room)
        return candidate
      }
    }
    return null
  }

  const beacons: EdgeBeacon[] = []
  const rest: typeof offscreen = []
  for (const entry of offscreen) {
    const placement = beacons.length < EDGE_BEACON_LIMIT ? place(entry.dx, entry.dy) : null
    if (placement) {
      beacons.push({ id: entry.window.id, title: entry.window.title, ...placement })
    } else {
      rest.push(entry)
    }
  }
  if (rest.length === 0) {
    return { beacons, overflow: null }
  }
  const placement = place(
    rest.reduce((sum, entry) => sum + entry.dx, 0) / rest.length,
    rest.reduce((sum, entry) => sum + entry.dy, 0) / rest.length,
  )
  return {
    beacons,
    overflow: placement && {
      count: rest.length,
      ids: rest.map(entry => entry.window.id),
      ...placement,
    },
  }
}
