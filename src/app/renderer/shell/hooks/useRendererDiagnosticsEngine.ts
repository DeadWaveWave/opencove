import { useEffect } from 'react'
import { rendererDiagnosticsEngine } from '@app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'

/**
 * Runs the renderer's samplers and incident recorder for as long as the caller is mounted. It
 * returns nothing and subscribes to nothing: a sample re-renders only the components that display it.
 */
export function useRendererDiagnosticsEngine(): void {
  useEffect(() => rendererDiagnosticsEngine.start(), [])
}
