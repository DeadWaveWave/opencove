import type { CoveScenePalette, CoveSceneSize } from './coveScene'
import { COVE_LATTICE_FRAGMENT, COVE_SCENE_FRAGMENT, COVE_SCENE_VERTEX } from './coveSceneShader'

export interface CoveSceneFrame {
  size: CoveSceneSize
  palette: CoveScenePalette
  /** Seconds; moves the water. */
  time: number
  /** 0 to 1: how far the light has risen. */
  dawn: number
}

export interface CoveSceneGl {
  draw: (frame: CoveSceneFrame) => void
  dispose: () => void
}

interface Resources {
  scene: WebGLProgram
  lattice: WebGLProgram
  buffer: WebGLBuffer
  framebuffer: WebGLFramebuffer
  /** The seams' and the points' colours, one texel per cell. */
  textures: readonly [WebGLTexture, WebGLTexture]
  columns: number
  rows: number
}

function compile(gl: WebGL2RenderingContext, fragmentSource: string): WebGLProgram {
  const program = gl.createProgram()
  for (const [type, source] of [
    [gl.VERTEX_SHADER, COVE_SCENE_VERTEX],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type)
    if (!shader) {
      throw new Error('cove scene: cannot create shader')
    }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  // Both programs share the one buffer of the one triangle.
  gl.bindAttribLocation(program, 0, 'position')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(gl.getProgramInfoLog(program) ?? 'cove scene: link failed')
  }
  return program
}

function createResources(gl: WebGL2RenderingContext): Resources {
  const scene = compile(gl, COVE_SCENE_FRAGMENT)
  const lattice = compile(gl, COVE_LATTICE_FRAGMENT)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  const framebuffer = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  const createTarget = (attachment: number): WebGLTexture => {
    const texture = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, attachment, gl.TEXTURE_2D, texture, 0)
    return texture
  }
  const textures = [createTarget(gl.COLOR_ATTACHMENT0), createTarget(gl.COLOR_ATTACHMENT1)] as const
  gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
  return { scene, lattice, buffer, framebuffer, textures, columns: 0, rows: 0 }
}

/**
 * The scene on WebGL2. Null when WebGL2 is unavailable or would only run in software, so the caller
 * paints the still picture instead. A lost context is reported and, once the browser restores it,
 * every resource is rebuilt.
 */
export function createCoveSceneGl(
  canvas: HTMLCanvasElement,
  callbacks: { onLost: () => void; onRestored: () => void },
): CoveSceneGl | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  })
  if (!gl) {
    return null
  }
  let resources: Resources | null
  try {
    resources = createResources(gl)
  } catch {
    return null
  }

  const onLost = (event: Event): void => {
    // Without preventDefault the browser never offers the context back.
    event.preventDefault()
    resources = null
    callbacks.onLost()
  }
  const onRestored = (): void => {
    try {
      resources = createResources(gl)
    } catch {
      return
    }
    callbacks.onRestored()
  }
  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)

  return {
    draw({ size, palette, time, dawn }): void {
      if (!resources || gl.isContextLost()) {
        return
      }
      const { scene, lattice, framebuffer, textures } = resources
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width
        canvas.height = size.height
      }
      const columns = Math.ceil(size.width / size.cell)
      const rows = Math.ceil(size.height / size.cell)
      if (resources.columns !== columns || resources.rows !== rows) {
        for (const texture of textures) {
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.RGBA8,
            columns,
            rows,
            0,
            gl.RGBA,
            gl.UNSIGNED_BYTE,
            null,
          )
        }
        resources.columns = columns
        resources.rows = rows
      }

      const at = (program: WebGLProgram, name: string) => gl.getUniformLocation(program, name)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
      gl.viewport(0, 0, columns, rows)
      gl.useProgram(scene)
      gl.uniform2f(at(scene, 'uSize'), size.width, size.height)
      gl.uniform1f(at(scene, 'uCell'), size.cell)
      gl.uniform1f(at(scene, 'uTime'), time)
      gl.uniform1f(at(scene, 'uDawn'), dawn)
      gl.uniform1f(at(scene, 'uPaper'), palette.paper ? 1 : 0)
      gl.uniform3f(at(scene, 'uGround'), ...palette.ground)
      gl.uniform3f(at(scene, 'uDeep'), ...palette.deep)
      gl.uniform3f(at(scene, 'uLight'), ...palette.light)
      gl.uniform3f(at(scene, 'uPale'), ...palette.pale)
      gl.drawArrays(gl.TRIANGLES, 0, 3)

      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, size.width, size.height)
      gl.useProgram(lattice)
      textures.forEach((texture, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, texture)
      })
      gl.uniform1i(at(lattice, 'uSeam'), 0)
      gl.uniform1i(at(lattice, 'uPoint'), 1)
      gl.uniform1i(at(lattice, 'uHeight'), size.height)
      gl.uniform1i(at(lattice, 'uCell'), size.cell)
      gl.uniform1i(at(lattice, 'uPointSize'), size.point)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.activeTexture(gl.TEXTURE0)
    },
    dispose(): void {
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      if (resources && !gl.isContextLost()) {
        resources.textures.forEach(texture => gl.deleteTexture(texture))
        gl.deleteFramebuffer(resources.framebuffer)
        gl.deleteBuffer(resources.buffer)
        gl.deleteProgram(resources.scene)
        gl.deleteProgram(resources.lattice)
      }
      resources = null
      // Give the context back now rather than at garbage collection: terminals share the budget.
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
