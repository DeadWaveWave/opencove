import { useCallback, type RefObject } from 'react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import type {
  CanvasWheelBehavior,
  CanvasWheelZoomModifier,
} from '@contexts/settings/domain/agentSettings'
import { useReadCanvasUi } from '../../../store/canvasStoreContext'
import { resolveCanvasInputMode } from '../../../utils/inputModality'
import type { TerminalNodeData } from '../../../types'
import { useWorkspaceCanvasTrackpadGestures } from './useTrackpadGestures'

interface UseWorkspaceCanvasInputModeParams {
  workspaceId: string
  canvasInputModeSetting: 'mouse' | 'trackpad' | 'auto'
  canvasWheelBehaviorSetting: CanvasWheelBehavior
  canvasWheelZoomModifierSetting: CanvasWheelZoomModifier
  canvasRef: RefObject<HTMLDivElement | null>
  reactFlow: ReactFlowInstance<Node<TerminalNodeData>>
}

export function useWorkspaceCanvasInputMode({
  workspaceId,
  canvasInputModeSetting,
  canvasWheelBehaviorSetting,
  canvasWheelZoomModifierSetting,
  canvasRef,
  reactFlow,
}: UseWorkspaceCanvasInputModeParams): {
  useManualCanvasWheelGestures: boolean
  handleCanvasWheelCapture: (event: WheelEvent) => void
  readIsTrackpadCanvasMode: () => boolean
} {
  // The gesture hook owns the detector and the lock (#647 S8) and writes the detected mode and the
  // capture flag to the canvas store (#821 item 4). What renders with them subscribes there; the
  // handlers that branch on the mode ask `readIsTrackpadCanvasMode` when they run.
  const { handleCanvasWheelCapture } = useWorkspaceCanvasTrackpadGestures({
    workspaceId,
    canvasInputModeSetting,
    canvasWheelBehaviorSetting,
    canvasWheelZoomModifierSetting,
    canvasRef,
    reactFlow,
  })
  const readUi = useReadCanvasUi()
  const readIsTrackpadCanvasMode = useCallback(
    () => resolveCanvasInputMode(canvasInputModeSetting, readUi().detectedInputMode) === 'trackpad',
    [canvasInputModeSetting, readUi],
  )
  const useManualCanvasWheelGestures =
    canvasInputModeSetting !== 'mouse' || canvasWheelBehaviorSetting === 'pan'

  return { useManualCanvasWheelGestures, handleCanvasWheelCapture, readIsTrackpadCanvasMode }
}
