import {
  isDifferentPlace,
  isSameCameraView,
  type CameraSize,
  type CameraView,
} from './cameraFraming'

// Where the camera of each project has been: the list behind "back" and "forward", and the way back
// of a zoom that a second press undoes. It outlives a project switch, which makes the canvas store
// anew, and is never persisted: after a restart there is nothing to go back to.

const MAX_PLACES = 50

interface ToggledZoom {
  target: CameraView
  origin: CameraView
  heading: 'target' | 'origin'
  /** Until when the flight lasts: the camera is between two places, but the intent is known. */
  arrivesAtMs: number
}

interface VisitedPlace {
  /** Where the camera arrived, which decides whether it has left. */
  arrival: CameraView
  /** Where it rested last while it was there, which is what a step returns to. */
  view: CameraView
}

interface CameraHistory {
  places: VisitedPlace[]
  index: number
  /** A step through the list is on its way, so the place it lands on is not a new one. */
  isStepping: boolean
  zooms: Map<string, ToggledZoom>
}

const histories = new Map<string, CameraHistory>()

function historyOf(workspaceId: string): CameraHistory {
  let history = histories.get(workspaceId)
  if (!history) {
    history = { places: [], index: -1, isStepping: false, zooms: new Map() }
    histories.set(workspaceId, history)
  }
  return history
}

function visit(history: CameraHistory, view: CameraView, size: CameraSize): void {
  const current = history.places[history.index]
  if (current && !isDifferentPlace(current.arrival, view, size)) {
    current.view = view
    return
  }
  const place = { arrival: view, view }
  history.places = [...history.places.slice(0, history.index + 1), place].slice(-MAX_PLACES)
  history.index = history.places.length - 1
}

/**
 * The camera came to rest. `previous` is where it rested before, which starts the list. Landing on
 * a step's own place adds nothing; going anywhere else drops the views ahead.
 */
export function recordSettledCamera(
  workspaceId: string,
  view: CameraView,
  previous: CameraView,
  size: CameraSize,
): void {
  const history = historyOf(workspaceId)
  if (history.places.length === 0) {
    visit(history, previous, size)
  }
  history.isStepping = false
  visit(history, view, size)
}

/** The view one step back or forward, or null at the end of the list. `current` is the camera now. */
export function stepCameraHistory(
  workspaceId: string,
  step: -1 | 1,
  current: CameraView,
  size: CameraSize,
): CameraView | null {
  const history = historyOf(workspaceId)
  if (!history.isStepping) {
    // A pan that has not come to rest yet is a place too.
    visit(history, current, size)
  }
  const place = history.places[history.index + step]
  if (!place) {
    return null
  }
  history.index += step
  history.isStepping = true
  return place.view
}

/**
 * Where a zoom goes: to `target`, or, when it already brought the camera there, back to where the
 * camera was. What it shows may have moved or grown since; then `target` is a new place to go to.
 * `key` names what the zoom shows, so each window has its own way back.
 */
export function toggleCameraZoom(
  workspaceId: string,
  key: string,
  target: CameraView,
  current: CameraView,
  { size, nowMs, durationMs }: { size: CameraSize; nowMs: number; durationMs: number },
): CameraView {
  const history = historyOf(workspaceId)
  const { zooms } = history
  const zoom = zooms.get(key)
  const isFlying = zoom !== undefined && nowMs < zoom.arrivesAtMs
  const hasArrived = zoom !== undefined && !isFlying && isSameCameraView(current, zoom.target)
  const arrivesAtMs = nowMs + durationMs
  if (
    zoom &&
    (isFlying ? zoom.heading === 'target' : hasArrived && isSameCameraView(target, zoom.target)) &&
    !isSameCameraView(zoom.origin, zoom.target)
  ) {
    zooms.set(key, { ...zoom, heading: 'origin', arrivesAtMs })
    const previous = history.places[history.index - 1]
    if (previous && !isDifferentPlace(previous.arrival, zoom.origin, size)) {
      // Going back where the zoom came from is a step back, not a third place.
      history.index -= 1
      history.isStepping = true
    }
    return zoom.origin
  }
  zooms.set(key, {
    target,
    origin: isFlying || hasArrived ? zoom.origin : current,
    heading: 'target',
    arrivesAtMs,
  })
  return target
}

/** @internal */
export function resetCameraHistoryForTests(): void {
  histories.clear()
}
