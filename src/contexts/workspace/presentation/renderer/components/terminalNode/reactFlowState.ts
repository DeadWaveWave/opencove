import type { useStoreApi } from '@xyflow/react'

type ReactFlowCoveState = {
  coveViewportInteractionActive?: boolean
  transform?: [number, number, number]
}

export function selectViewportZoom(state: unknown): number {
  const zoom = (state as ReactFlowCoveState).transform?.[2] ?? 1
  return Number.isFinite(zoom) && zoom > 0 ? zoom : 1
}

export function selectViewportInteractionActive(state: unknown): boolean {
  return (state as ReactFlowCoveState).coveViewportInteractionActive ?? false
}

/**
 * The one writer of the viewport interaction flag, a custom field of React Flow's store. It
 * describes the camera's movement, and its readers (the terminals) read it with the camera.
 */
export function writeViewportInteractionActive(
  store: ReturnType<typeof useStoreApi>,
  active: boolean,
): void {
  store.setState({ coveViewportInteractionActive: active } as unknown as Parameters<
    typeof store.setState
  >[0])
}
