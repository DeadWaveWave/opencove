import { useStore } from 'zustand'
import { rendererDiagnosticsStore } from './rendererDiagnosticsEngine'
import type { RendererDiagnosticsState } from './rendererDiagnosticsStore'

/** Subscribes to one slice. Select a slice or a primitive, never the whole state. */
export function useRendererDiagnostics<T>(selector: (state: RendererDiagnosticsState) => T): T {
  return useStore(rendererDiagnosticsStore, selector)
}
