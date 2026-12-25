import { describe, expect, it, vi } from 'vitest'
import { createWallGl } from './wallGl'

const callbacks = { onLost: () => {}, onRestored: () => {} }

function canvasWith(renderer: string) {
  const loseContext = vi.fn()
  const gl = {
    RENDERER: 1,
    getExtension: (name: string) =>
      name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 2 } : { loseContext },
    getParameter: (name: number) => (name === 2 ? renderer : 'WebKit WebGL'),
    createProgram: () => {
      throw new Error('drawing on the GPU')
    },
  }
  return { canvas: { getContext: () => gl } as unknown as HTMLCanvasElement, loseContext }
}

describe('the wall on WebGL', () => {
  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    'llvmpipe (LLVM 17.0.6, 256 bits)',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0, D3D11)',
  ])('leaves a machine without a GPU to Canvas 2D: %s', renderer => {
    const { canvas, loseContext } = canvasWith(renderer)
    expect(createWallGl(canvas, callbacks)).toBeNull()
    expect(loseContext).toHaveBeenCalledOnce()
  })

  it('draws on a GPU', () => {
    const { canvas, loseContext } = canvasWith('ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro)')
    expect(() => createWallGl(canvas, callbacks)).toThrow('drawing on the GPU')
    expect(loseContext).not.toHaveBeenCalled()
  })
})
