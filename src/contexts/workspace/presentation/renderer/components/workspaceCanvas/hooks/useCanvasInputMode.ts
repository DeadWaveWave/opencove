import type { MutableRefObject } from 'react'
import type { Node, ReactFlowInstance } from '@xyflow/react'
import type {
  CanvasWheelBehavior,
  CanvasWheelZoomModifier,
} from '@contexts/settings/domain/agentSettings'
import type { DetectedCanvasInputMode } from '../../../utils/inputModality'
import type { TerminalNodeData } from '../../../types'
import { useWorkspaceCanvasTrackpadGestures } from './useTrackpadGestures'

interface UseWorkspaceCanvasInputModeParams {
  workspaceId: string
  canvasInputModeSetting: 'mouse' | 'trackpad' | 'auto'
  canvasWheelBehaviorSetting: CanvasWheelBehavior
  canvasWheelZoomModifierSetting: CanvasWheelZoomModifier
  canvasRef: MutableRefObject<HTMLDivElement | null>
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
  resolvedCanvasInputMode: DetectedCanvasInputMode
  isTrackpadCanvasMode: boolean
  useManualCanvasWheelGestures: boolean
  handleCanvasWheelCapture: (event: WheelEvent) => void
  isCanvasWheelGestureCaptureActive: boolean
} {
  // The gesture hook owns the detector, the lock and the capture flag (#647 S8); what the canvas
  // renders with is derived here from its detected mode and the setting.
  const { handleCanvasWheelCapture, detectedCanvasInputMode, isCanvasWheelGestureCaptureActive } =
    useWorkspaceCanvasTrackpadGestures({
      workspaceId,
      canvasInputModeSetting,
      canvasWheelBehaviorSetting,
      canvasWheelZoomModifierSetting,
      canvasRef,
      reactFlow,
    })
  const resolvedCanvasInputMode =
    canvasInputModeSetting === 'auto' ? detectedCanvasInputMode : canvasInputModeSetting
  const isTrackpadCanvasMode = resolvedCanvasInputMode === 'trackpad'
  const useManualCanvasWheelGestures =
    canvasInputModeSetting !== 'mouse' || canvasWheelBehaviorSetting === 'pan'

  return {
    resolvedCanvasInputMode,
    isTrackpadCanvasMode,
    useManualCanvasWheelGestures,
    handleCanvasWheelCapture,
    isCanvasWheelGestureCaptureActive,
  }
}
