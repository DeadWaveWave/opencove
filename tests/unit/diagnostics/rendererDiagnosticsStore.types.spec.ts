import { describe, expect, expectTypeOf, it } from 'vitest'
import { rendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'

describe('renderer diagnostics store surface', () => {
  it('exports the store read-only: only the engine holds the writable store', () => {
    expect(Object.keys(rendererDiagnosticsStore).sort()).toEqual([
      'getInitialState',
      'getState',
      'subscribe',
    ])
    expectTypeOf(rendererDiagnosticsStore.getState().status).toBeString()
    // @ts-expect-error a component must not write the shared diagnostics store
    expectTypeOf(rendererDiagnosticsStore.setState).toBeFunction()
  })
})
