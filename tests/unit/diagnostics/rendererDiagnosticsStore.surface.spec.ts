import { describe, expect, it } from 'vitest'
import { rendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'

// The type is the guard (`RendererDiagnosticsStore` has no `setState`, so a component that writes
// the store fails `pnpm check`); this pins the runtime object to the same surface.
describe('renderer diagnostics store surface', () => {
  it('exports the store read-only: only the engine holds the writable store', () => {
    expect(Object.keys(rendererDiagnosticsStore).sort()).toEqual([
      'getInitialState',
      'getState',
      'subscribe',
    ])
    expect('setState' in rendererDiagnosticsStore).toBe(false)
  })
})
