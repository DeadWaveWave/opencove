import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { clearAndSeedWorkspace, launchApp, testWorkspacePath } from './workspace-canvas.helpers'

test.skip(process.platform !== 'win32', 'Windows only')

const probeDir = path.join(testWorkspacePath, 'scripts', 'probe795')
const variants = ['raw'] as const
const x10High = '\u001b[M' + String.fromCharCode(32 + 64, 32 + 120, 32 + 120)
const x10Low = '\u001b[M' + String.fromCharCode(32 + 64, 32 + 10, 32 + 10)
const sgr = '\u001b[<64;10;10M'
const cases: Array<[string, string]> = [
  ['x10High-binary', x10High],
  ['x10Low-binary', x10Low],
  ['sgr-binary', sgr],
]

for (const variant of variants) {
  test(`probe stdin variant ${variant}`, async () => {
    fs.rmSync(path.join(os.tmpdir(), 'probe795-hops.log'), { force: true })
    const out = path.join(os.tmpdir(), `probe795-${variant}-${Date.now()}.log`)
    const nodeId = `probe-${variant}`
    const { electronApp, window } = await launchApp({ cleanupUserDataDir: false })
    try {
      await clearAndSeedWorkspace(window, [
        { id: nodeId, title: nodeId, position: { x: 120, y: 120 }, width: 640, height: 360 },
      ])
      const terminal = window.locator('.terminal-node').first()
      await expect(terminal).toBeVisible()
      await terminal.locator('.xterm').click()
      await expect(terminal.locator('.xterm-helper-textarea')).toBeFocused()
      const cmd =
        variant === 'records'
          ? `powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(probeDir, 'console-records.ps1')}" "${out}"`
          : `node "${path.join(probeDir, 'stdin-hex.mjs')}" ${variant} "${out}"`
      await window.keyboard.type(cmd)
      await window.keyboard.press('Enter')
      await expect
        .poll(() => (fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : ''), { timeout: 40000 })
        .toContain('READY')
      for (const [label, report] of cases) {
        await window.evaluate(
          ({ id, data }) => window.__opencoveTerminalSelectionTestApi?.emitBinaryInput(id, data),
          { id: nodeId, data: report },
        )
        await window.waitForTimeout(1500)
        fs.appendFileSync(out, `--- after ${label}\n`)
      }
      await window.keyboard.type('zz')
      await window.waitForTimeout(1500)
      const hops = path.join(os.tmpdir(), 'probe795-hops.log')
      console.log(`PROBE795HOPS\n${fs.existsSync(hops) ? fs.readFileSync(hops, 'utf8') : 'no hops file'}`)
      console.log(`PROBE795 ${variant}\n${fs.readFileSync(out, 'utf8')}`)
    } finally {
      await electronApp.close()
    }
  })
}
