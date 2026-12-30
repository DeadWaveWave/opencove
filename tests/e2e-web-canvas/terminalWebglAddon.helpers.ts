import path from 'node:path'
import type { Page } from '@playwright/test'

/** The package ships one build per module system: Vite bundles the first, Vitest loads the second. */
export const webglAddonBuilds = ['addon-webgl.mjs', 'addon-webgl.js'] as const
export type WebglAddonBuild = (typeof webglAddonBuilds)[number]

/** Chromium reports the observed canvas size in real device pixels only for a real scale factor. */
export const deviceScaleFactor = 2

const origin = 'http://terminal-webgl-addon.invalid'
const xtermDir = path.resolve('node_modules/@xterm')

type RendererInternals = {
  _canvas: HTMLCanvasElement
  _gl: WebGL2RenderingContext
  dimensions: { device: { cell: { width: number; height: number } } }
}

type TerminalInternals = {
  cols: number
  rows: number
  open: (element: HTMLElement) => void
  loadAddon: (addon: object) => void
  resize: (cols: number, rows: number) => void
  _core: { _renderService: { _renderer: { value: RendererInternals } } }
}

type AddonInternals = {
  setRasterScale: (scale: number) => boolean
}

type AddonWindow = {
  Terminal: new (options: object) => TerminalInternals
  WebglAddon: new () => AddonInternals
}

/** Runs in the page. Reads what the GPU was given, not the sizes the renderer computed. */
function createFixture() {
  const { Terminal, WebglAddon } = window as unknown as AddonWindow
  const terminals: { terminal: TerminalInternals; addon: AddonInternals }[] = []
  const renderer = (index: number) =>
    terminals[index]!.terminal._core._renderService._renderer.value
  const frames = async (count: number): Promise<void> => {
    await new Promise<void>(resolve => {
      const step = (left: number) =>
        left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1))
      step(count)
    })
  }

  return {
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
      const addon = new WebglAddon()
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
        addon ? import(addon) : (window as unknown as { WebglAddon: object }).WebglAddon,
      ])
      Object.assign(window, { Terminal, WebglAddon })
    },
    {
      xterm: `${origin}/xterm.mjs`,
      addon: build === 'addon-webgl.mjs' ? `${origin}/${build}` : null,
    },
  )
  await page.evaluate(`window.webglFixture = (${createFixture.toString()})()`)
}
