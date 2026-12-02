/* eslint-disable */
// TEMPORARY diagnostic, experiment branch only (Windows): the same output as the raw PTY snapshot,
// as the rendered xterm buffer, and as a file, plus the column counts on each side.
import { test } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { promptApp, createCliTerminal } from './agent.initial-prompt-argv.helpers'

function firstDiff(a: string, b: string) {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return { index: i, a: a.slice(Math.max(0, i - 12), i + 12), b: b.slice(Math.max(0, i - 12), i + 12) }
  return a.length === b.length ? null : { index: n, lenA: a.length, lenB: b.length }
}

test('conpty wrap versus xterm buffer', async () => {
  const f = await promptApp()
  try {
    const binding = await createCliTerminal(f.window)
    await f.window.waitForTimeout(1500)
    const prompt = 'Explain this\r\n中文 "quotes"; $value `literal`'
    await writeFile(join(f.workspace, 'prompt.txt'), prompt)
    const send = (data: string) =>
      f.window.evaluate(async p => window.opencoveApi.controlSurface.invoke({ kind: 'command', id: 'session.writeNode', payload: { ...p.binding, data: p.data + '\r' } }), { binding, data })
    const results: any[] = []
    const cases = [
      { name: 'cli-json', cmd: 'opencove node create agent --provider pi --prompt-file ./prompt.txt -o json', file: true },
      { name: 'synthetic-wide', cmd: `Write-Output ('{"k":"' + ('中文abc' * 40) + '"}')`, file: false },
      { name: 'synthetic-ascii', cmd: `Write-Output ('{"k":"' + ('abcdefghij' * 30) + '"}')`, file: false },
    ]
    for (const c of cases) {
      const tag = `OCX_${c.name.replaceAll('-', '_')}`
      // ground truth: the same command redirected to a file
      let truth = ''
      if (c.file) {
        await send(`${c.cmd} > ./truth-${c.name}.out; Write-Output ('${tag}' + '_TRUTH')`)
      } else {
        await send(`(${c.cmd.replace(/^Write-Output /, '')}) | Set-Content -Encoding utf8 ./truth-${c.name}.out; Write-Output ('${tag}' + '_TRUTH')`)
      }
      await f.window.waitForTimeout(4000)
      const cols = await f.window.evaluate(id => window.__opencoveTerminalSelectionTestApi!.getSize(id), binding.nodeId)
      await send(`Write-Output ('${tag}' + '_BEGIN'); ${c.cmd}; Write-Output ('${tag}' + '_END'); Write-Output ('width=' + $Host.UI.RawUI.WindowSize.Width)`)
      await f.window.waitForTimeout(5000)
      const snap = await f.window.evaluate(async sid => (await window.opencoveApi.pty.snapshot({ sessionId: sid })).data, binding.sessionId)
      const stripped = stripVTControlCharacters(snap).replaceAll('\r', '')
      const seg = stripped.slice(stripped.lastIndexOf(`${tag}_BEGIN`) + `${tag}_BEGIN`.length, stripped.lastIndexOf(`${tag}_END`)).replaceAll('\n', '')
      const buf: any = await f.window.evaluate(id => window.__opencoveTerminalSelectionTestApi!.getBufferText(id, 'OCX_'), binding.nodeId)
      const lines: string[] = buf?.viewportLines ?? []
      const bufText = lines.filter(l => l != null).join('')
      const bi = bufText.lastIndexOf(`${tag}_BEGIN`)
      const bufSeg = bi >= 0 ? bufText.slice(bi + `${tag}_BEGIN`.length, bufText.lastIndexOf(`${tag}_END`)) : null
      const raw = await readFile(join(f.workspace, `truth-${c.name}.out`)).catch(() => Buffer.from(''))
      truth = (raw[0] === 0xff && raw[1] === 0xfe ? raw.subarray(2).toString('utf16le') : raw.toString('utf8')).replace(/\r?\n/g, '').trim()
      const parses = (t: string | null) => { try { JSON.parse(t ?? ''); return true } catch { return false } }
      const shellWidth = /width=(\d+)/.exec(stripped.slice(stripped.lastIndexOf(`${tag}_END`)))?.[1]
      results.push({
        case: c.name, xtermSize: cols, shellWidth, truthLen: truth.length, snapshotLen: seg.length, xtermBufferLen: bufSeg?.length ?? null,
        snapshotEqualsTruth: seg === truth, xtermEqualsTruth: bufSeg === truth,
        snapshotVsTruth: firstDiff(seg, truth), xtermVsTruth: bufSeg == null ? 'marker not in viewport' : firstDiff(bufSeg, truth),
        viewportLineCount: lines.length, snapshotParses: parses(seg), xtermParses: parses(bufSeg), truthParses: parses(truth), snapshotSample: seg.slice(0, 500), xtermSample: (bufSeg ?? '').slice(0, 500), truthSample: truth.slice(0, 500),
      })
    }
    console.log('CONPTY ' + JSON.stringify({ platform: process.platform, electron: await f.electronApp.evaluate(() => process.versions.electron), results }))
  } finally {
    await f.close()
  }
})
