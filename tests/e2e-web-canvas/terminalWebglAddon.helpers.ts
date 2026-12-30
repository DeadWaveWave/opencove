import path from 'node:path'
import type { Page } from '@playwright/test'

/** The package ships one build per module system: Vite bundles the first, Vitest loads the second. */
export const webglAddonBuilds = ['addon-webgl.mjs', 'addon-webgl.js'] as const
export type WebglAddonBuild = (typeof webglAddonBuilds)[number]

/** Chromium reports the observed canvas size in real device pixels only for a real scale factor. */
export const deviceScaleFactor = 2
/** GL texture units, so atlas pages, the page may use. The first merge comes at the sixth page. */
const textureUnits = 5

const origin = 'http://terminal-webgl-addon.invalid'
const xtermDir = path.resolve('node_modules/@xterm')

type AtlasInternals = {
  pages: { canvas: HTMLCanvasElement }[]
  _pagePixelBudget: () => number
  _evictionIntervalMs: () => number
}

type RendererInternals = {
  _canvas: HTMLCanvasElement
  _gl: WebGL2RenderingContext
  _charAtlas: AtlasInternals
  _glyphRenderer: {
    value: { _atlasTextures: { texture: WebGLTexture }[]; beginFrame: () => boolean }
  }
  dimensions: { device: { cell: { width: number; height: number } } }
}

type TerminalInternals = {
  cols: number
  rows: number
  open: (element: HTMLElement) => void
  loadAddon: (addon: object) => void
  resize: (cols: number, rows: number) => void
  refresh: (start: number, end: number) => void
  registerCharacterJoiner: (joiner: (text: string) => [number, number][]) => number
  write: (data: string, callback: () => void) => void
  _core: { _renderService: { _renderer: { value: RendererInternals } } }
}

type AddonInternals = {
  setRasterScale: (scale: number) => boolean
  clearTextureAtlas: () => void
}

type AddonWindow = {
  Terminal: new (options: object) => TerminalInternals
  WebglAddon: new (preserveDrawingBuffer: boolean) => AddonInternals
}

/** Runs in the page. Reads what the GPU was given, not the sizes the renderer computed. */
function createFixture(units: number) {
  const { Terminal, WebglAddon } = window as unknown as AddonWindow
  const gl2 = WebGL2RenderingContext.prototype
  const { getParameter, bindTexture, texImage2D, deleteTexture, generateMipmap } = gl2
  const boundTextures = new WeakMap<WebGL2RenderingContext, WebGLTexture | null>()
  const textures = new WeakMap<WebGLTexture, { width: number; height: number; mipmaps: boolean }>()

  gl2.getParameter = function (name) {
    return name === this.MAX_TEXTURE_IMAGE_UNITS ? units : getParameter.call(this, name)
  }
  gl2.bindTexture = function (target, texture) {
    boundTextures.set(this, texture)
    bindTexture.call(this, target, texture)
  }
  gl2.texImage2D = function (this: WebGL2RenderingContext, ...args: unknown[]) {
    const source = args[5] as HTMLCanvasElement
    const [width, height] =
      args.length === 6 ? [source.width, source.height] : [args[3] as number, args[4] as number]
    textures.set(boundTextures.get(this)!, { width, height, mipmaps: false })
    Reflect.apply(texImage2D, this, args)
  } as typeof gl2.texImage2D
  gl2.generateMipmap = function (target) {
    textures.get(boundTextures.get(this)!)!.mipmaps = true
    generateMipmap.call(this, target)
  }
  gl2.deleteTexture = function (texture) {
    if (texture) {
      textures.delete(texture)
    }
    deleteTexture.call(this, texture)
  }

  const terminals: { terminal: TerminalInternals; addon: AddonInternals }[] = []
  const renderer = (index: number) =>
    terminals[index]!.terminal._core._renderService._renderer.value
  const atlas = (index: number) => renderer(index)._charAtlas
  const frames = async (count: number): Promise<void> => {
    await new Promise<void>(resolve => {
      const step = (left: number) =>
        left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1))
      step(count)
    })
  }
  const megabytes = (bytes: number) => bytes / 2 ** 20
  const write = async (index: number, data: string): Promise<void> => {
    await new Promise<void>(resolve => terminals[index]!.terminal.write(data, resolve))
    await frames(2)
  }
  /** Distinct glyphs: every cell has its own colour, and no two seeds share one. */
  const writeScreen = async (index: number, seed: number): Promise<void> => {
    const { cols, rows } = terminals[index]!.terminal
    const lines: string[] = []
    for (let y = 0; y < rows; y += 1) {
      let line = ''
      for (let x = 0; x < cols - 1; x += 1) {
        const glyph = String.fromCharCode(33 + ((x * 7 + y * 11 + seed) % 93))
        line += `\x1b[38;2;${64 + seed};${80 + y * 8};${64 + x * 2}m${glyph}`
      }
      lines.push(line)
    }
    await write(index, `\x1b[H${lines.join('\r\n')}`)
  }
  /** The last frame as the renderer left it (the addon preserves its drawing buffer here). */
  const pixels = (index: number): Uint8Array => {
    const { _canvas: canvas, _gl: gl } = renderer(index)
    const data = new Uint8Array(canvas.width * canvas.height * 4)
    gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, data)
    return data
  }
  const differences = (left: Uint8Array, right: Uint8Array): number =>
    left.length === right.length
      ? left.reduce((count, value, at) => count + (value === right[at] ? 0 : 1), 0)
      : Number.NaN
  const pageMegabytes = (index: number): number =>
    megabytes(
      atlas(index).pages.reduce((sum, { canvas }) => sum + canvas.width * canvas.height * 4, 0),
    )

  return {
    write,
    writeScreen,
    pixels,
    differences,
    pageMegabytes,
    frames,
    atlas,
    addon: (index: number) => terminals[index]!.addon,
    terminal: (index: number) => terminals[index]!.terminal,

    addTerminal(cols: number, rows: number, { rasterScale = 1, letterSpacing = 0 } = {}) {
      const element = document.createElement('div')
      element.style.cssText = `position:absolute;left:0;top:${terminals.length * 400}px;width:1200px;height:390px`
      document.body.append(element)
      const terminal = new Terminal({
        cols,
        rows,
        fontSize: 13,
        fontFamily: 'monospace',
        letterSpacing,
        cursorInactiveStyle: 'none',
        allowProposedApi: true,
      })
      terminal.open(element)
      const addon = new WebglAddon(true)
      terminal.loadAddon(addon)
      addon.setRasterScale(rasterScale)
      terminals.push({ terminal, addon })
    },

    /** Waits until the browser reported the canvas size to the addon, whose observer is older. */
    async canvasObserved(index: number) {
      const size = await new Promise<ResizeObserverSize>(resolve => {
        const observer = new ResizeObserver(([entry]) => {
          observer.disconnect()
          resolve(entry!.devicePixelContentBoxSize[0]!)
        })
        observer.observe(renderer(index)._canvas, { box: 'device-pixel-content-box' })
      })
      await frames(2)
      return [size.inlineSize, size.blockSize]
    },

    geometry(index: number) {
      const { _canvas: canvas, _gl: gl, dimensions } = renderer(index)
      const { cols, rows } = terminals[index]!.terminal
      const { cell } = dimensions.device
      const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array
      return {
        canvas: [canvas.width, canvas.height],
        viewport: [viewport[2], viewport[3]],
        cells: [cols * cell.width, rows * cell.height],
      }
    },

    async playScreens(index: number, count: number) {
      const played = { frames: [] as Uint8Array[], pageMegabytes: [] as number[] }
      for (let seed = 0; seed < count; seed += 1) {
        await writeScreen(index, seed)
        played.frames.push(pixels(index))
        played.pageMegabytes.push(pageMegabytes(index))
      }
      return played
    },
    /** The same screens again, each drawn into a new atlas, where no page can move. */
    async differencesFromNewAtlas(index: number, played: Uint8Array[]) {
      const counts: number[] = []
      for (const [seed, frame] of played.entries()) {
        for (const rasterScale of [1.25, 1]) {
          for (const { addon } of terminals) {
            addon.setRasterScale(rasterScale)
          }
        }
        await writeScreen(index, seed)
        counts.push(differences(frame, pixels(index)))
      }
      return counts
    },

    pageSizes: (index: number) => atlas(index).pages.map(page => page.canvas.width),
    /** What this terminal keeps on the GPU, without the 1x1 placeholders of its unused slots. */
    textures(index: number) {
      const held = renderer(index)
        ._glyphRenderer.value._atlasTextures.map(({ texture }) => textures.get(texture)!)
        .filter(({ width }) => width > 1)
      return {
        sizes: held.map(({ width }) => width),
        megabytes: megabytes(
          held.reduce((sum, t) => sum + t.width * t.height * 4 * (t.mipmaps ? 4 / 3 : 1), 0),
        ),
      }
    },

    /** Records, for every later frame, whether it rebuilt the whole model. */
    recordFullRebuilds(index: number) {
      const glyphRenderer = renderer(index)._glyphRenderer.value
      const { beginFrame } = glyphRenderer
      const rebuilds: boolean[] = []
      glyphRenderer.beginFrame = function () {
        const rebuilt = beginFrame.call(this)
        rebuilds.push(rebuilt)
        return rebuilt
      }
      return rebuilds
    },
  }
}

declare global {
  interface Window {
    webglFixture: ReturnType<typeof createFixture>
  }
}

/** Opens a blank page that runs one build exactly as the package ships it. */
export async function openWebglAddonPage(page: Page, build: WebglAddonBuild): Promise<void> {
  const files: Record<string, string> = {
    '/xterm.mjs': 'xterm/lib/xterm.mjs',
    '/xterm.css': 'xterm/css/xterm.css',
    [`/${build}`]: `addon-webgl/lib/${build}`,
  }
  await page.route(`${origin}/**`, async route => {
    const file = files[new URL(route.request().url()).pathname]
    await (file
      ? route.fulfill({ path: path.join(xtermDir, file) })
      : route.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }))
  })
  await page.goto(`${origin}/`)
  await page.addStyleTag({ url: `${origin}/xterm.css` })
  if (build === 'addon-webgl.js') {
    await page.addScriptTag({ url: `${origin}/${build}` })
  }
  await page.evaluate(
    async ({ xterm, addon }) => {
      const [{ Terminal }, { WebglAddon }] = await Promise.all([
        import(xterm),
        addon
          ? (import(addon) as Promise<{ WebglAddon: object }>)
          : (window as unknown as { WebglAddon: { WebglAddon: object } }).WebglAddon,
      ])
      Object.assign(window, { Terminal, WebglAddon })
    },
    {
      xterm: `${origin}/xterm.mjs`,
      addon: build === 'addon-webgl.mjs' ? `${origin}/${build}` : null,
    },
  )
  await page.evaluate(`window.webglFixture = (${createFixture.toString()})(${textureUnits})`)
}
