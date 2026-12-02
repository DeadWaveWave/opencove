/* eslint-disable */
// TEMPORARY diagnostic, experiment branch only: why is the first spark frame late on Electron 45?
import { test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp } from './workspace-canvas.helpers'
import { installPixelDrawProbe, readPixelDrawProbe } from './workspace-canvas.pixel-draw-probe'

test('diagnose first spark frame', async ({ browserName }, testInfo) => {
  void browserName
  const { electronApp, window } = await launchApp({ windowMode: 'inactive', deviceScaleFactor: 2 })
  try {
    await window.emulateMedia({ reducedMotion: 'no-preference' })
    await clearAndSeedWorkspace(
      window,
      [
        { id: 'spark-note-1', kind: 'note', title: 'LOD sparks', position: { x: 100, y: 80 }, width: 300, height: 240, task: { text: 'First note' } },
        { id: 'spark-note-2', kind: 'note', title: 'Second window', position: { x: 450, y: 80 }, width: 300, height: 240, task: { text: 'Second note' } },
      ],
      { settings: { canvasBackgroundStyle: 'off', nodeCreationPixelEffectEnabled: false, nodeClosePixelEffectEnabled: false, agentWorkingPixelEffectEnabled: true } },
    )
    await installPixelDrawProbe(window)
    await window.evaluate(() => {
      const w = window as any
      const log: any = { raf: [], lod: [], long: [], vis: [], rafCalls: [] }
      w.__diag = log
      const root = document.querySelector('.workspace-canvas')!
      root.addEventListener('cove-space-visual-scale', () => log.lod.push({ t: performance.now(), lod: root.getAttribute('data-cove-lod') }))
      const raf = window.requestAnimationFrame.bind(window)
      window.requestAnimationFrame = (cb: FrameRequestCallback) => {
        log.rafCalls.push(performance.now())
        return raf(ts => { log.raf.push({ ts, at: performance.now() }); cb(ts) })
      }
      try { new PerformanceObserver(list => { for (const e of list.getEntries()) log.long.push({ start: e.startTime, dur: e.duration }) }).observe({ entryTypes: ['longtask'] }) } catch (e) { log.longErr = String(e) }
      document.addEventListener('visibilitychange', () => log.vis.push({ t: performance.now(), v: document.visibilityState }))
      log.state = { focus: document.hasFocus(), vis: document.visibilityState }
    })
    const t0 = await window.evaluate(() => performance.now())
    await window.evaluate(() => { (window as any).__diag.setZoomAt = performance.now(); return (window as any).__opencoveWorkspaceCanvasTestApi.setZoom(0.2) })
    await window.waitForTimeout(2500)
    const diag = await window.evaluate(() => (window as any).__diag)
    const frames = await readPixelDrawProbe(window)
    const setZoomAt = diag.setZoomAt
    const rel = (x: number) => Math.round(x - setZoomAt)
    const summary = {
      state: diag.state, longErr: diag.longErr,
      lodEventsMs: diag.lod.map((e: any) => ({ t: rel(e.t), lod: e.lod })),
      rafCallsMs: diag.rafCalls.map(rel).slice(0, 40),
      rafFiredMs: diag.raf.map((r: any) => rel(r.at)).slice(0, 40),
      longTasks: diag.long.map((l: any) => ({ start: rel(l.start), dur: Math.round(l.dur) })).slice(0, 20),
      vis: diag.vis,
      drawFramesMs: frames.map(f => ({ t: rel(f.at), px: f.pixels.length })).slice(0, 40),
    }
    console.log('DIAG ' + JSON.stringify(summary))
    await testInfo.attach('diag', { body: JSON.stringify(summary), contentType: 'application/json' })
  } finally {
    await electronApp.close()
  }
})
