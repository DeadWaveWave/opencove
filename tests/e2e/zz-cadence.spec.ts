/* eslint-disable */
// TEMPORARY diagnostic, experiment branch only: requestAnimationFrame cadence of a visible window.
import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.resolve(__dirname, '../../')
const SWITCHES = [
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
  '--disable-background-timer-throttling',
  '--disable-features=CalculateNativeWinOcclusion',
]

async function measure(page: Page, ms: number) {
  return page.evaluate(async duration => {
    const stamps: number[] = []
    let ticks = 0
    const timer = setInterval(() => ticks++, 100)
    await new Promise<void>(resolve => {
      const start = performance.now()
      const loop = (ts: number) => {
        stamps.push(ts)
        if (performance.now() - start < duration) requestAnimationFrame(loop)
        else resolve()
      }
      requestAnimationFrame(loop)
    })
    clearInterval(timer)
    const gaps = stamps.slice(1).map((t, i) => t - stamps[i]!)
    return {
      focus: document.hasFocus(),
      vis: document.visibilityState,
      raf: stamps.length,
      fps: Math.round((stamps.length / duration) * 1000),
      maxGapMs: Math.round(Math.max(0, ...gaps)),
      timerTicksPer3s: ticks,
    }
  }, ms)
}

async function windowState(app: ElectronApplication) {
  return app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0]!
    return { focused: w.isFocused(), visible: w.isVisible(), minimized: w.isMinimized() }
  })
}

const conditions: Array<{ name: string; env: Record<string, string>; args: string[]; production: boolean }> = [
  { name: 'A test-env (NODE_ENV=test, switches set by the app)', env: { NODE_ENV: 'test', OPENCOVE_E2E_WINDOW_MODE: 'inactive' }, args: [], production: false },
  { name: 'A0 test-env, app switches OFF (experiment gate)', env: { NODE_ENV: 'test', OPENCOVE_E2E_WINDOW_MODE: 'inactive', OPENCOVE_EXPERIMENT_NO_SWITCHES: '1' }, args: [], production: false },
  { name: 'A2 test-env, app switches OFF, switches on the command line', env: { NODE_ENV: 'test', OPENCOVE_E2E_WINDOW_MODE: 'inactive', OPENCOVE_EXPERIMENT_NO_SWITCHES: '1' }, args: SWITCHES, production: false },
  { name: 'B production (no NODE_ENV, no switches)', env: {}, args: [], production: true },
  { name: 'C production + the same switches on the command line', env: {}, args: SWITCHES, production: true },
]

for (const c of conditions) {
  test(`cadence ${c.name}`, async () => {
    const ud = mkdtempSync(path.join(tmpdir(), 'oc-cadence-'))
    const home = path.join(ud, 'home')
    mkdirSync(home, { recursive: true })
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) if (typeof v === 'string') env[k] = v
    delete env['ELECTRON_RUN_AS_NODE']
    delete env['NODE_ENV']
    Object.assign(env, { HOME: home, OPENCOVE_TEST_USER_DATA_DIR: ud, OPENCOVE_E2E_DISABLE_CRASH_FALLBACK: '1' }, c.env)
    const app = await electron.launch({ args: [...c.args, root], env, timeout: 60_000 })
    try {
      const page = await app.firstWindow()
      await page.waitForLoadState('domcontentloaded')
      await page.waitForTimeout(4000)
      const result: Record<string, unknown> = { condition: c.name, electron: await app.evaluate(() => process.versions.electron) }
      result.settle = { win: await windowState(app), page: await measure(page, 3000) }
      result.before = { win: await windowState(app), page: await measure(page, 3000) }
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.blur())
      await page.waitForTimeout(1000)
      result.afterBlur = { win: await windowState(app), page: await measure(page, 3000) }
      console.log('CADENCE ' + JSON.stringify(result))
    } finally {
      await app.close()
    }
  })
}
