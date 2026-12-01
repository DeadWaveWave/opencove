import { test } from '@playwright/test'
import { launchApp } from './workspace-canvas.helpers'

test('DBG visibility of an inactive window', async () => {
  const { electronApp, window } = await launchApp({ windowMode: 'inactive', deviceScaleFactor: 2 })
  try {
    const page = await window.evaluate(async () => {
      let frames = 0
      const start = performance.now()
      await new Promise<void>(resolve => {
        const tick = () => {
          frames += 1
          if (performance.now() - start < 2000) requestAnimationFrame(tick)
          else resolve()
        }
        requestAnimationFrame(tick)
      })
      return {
        visibilityState: document.visibilityState,
        hasFocus: document.hasFocus(),
        rafFramesIn2s: frames,
        dpr: window.devicePixelRatio,
      }
    })
    const main = await electronApp.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]
      return { isVisible: win.isVisible(), isFocused: win.isFocused(), isMinimized: win.isMinimized() }
    })
    console.log('::notice title=DBG-VISIBILITY::' + JSON.stringify({ page, main }))
  } finally {
    await electronApp.close()
  }
})
