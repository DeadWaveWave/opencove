// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { FilePathLinkProvider } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/file-path-link-provider'
import { UrlLinkProvider } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/url-link-provider'
import { isTerminalLinkSnapshotCurrent } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/terminal-link-snapshot'

const terminals: Terminal[] = []
async function output(text: string, cols: number) {
  const terminal = new Terminal({ allowProposedApi: true, cols, rows: 240, scrollback: 1000 })
  terminals.push(terminal)
  await new Promise<void>(resolve => terminal.write(text, resolve))
  return terminal
}
afterEach(() => terminals.splice(0).forEach(terminal => terminal.dispose()))

const path = `Sources/${'a中b文'.repeat(48)}/ACPClient.swift`
const fixtures = ['claude', 'codex'].flatMap(provider =>
  [60, 90, 120].map(cols => ({
    name: `${provider}-${cols}`,
    ...JSON.parse(readFileSync(`tests/fixtures/terminal-links/${provider}-${cols}.json`, 'utf8')),
  })),
) as Array<{
  name: string
  cols: number
  raw: string
  rows: Array<{ text: string; isWrapped: boolean; lastFilled: number; indent: number }>
}>

describe('terminal file links across TUI hard wraps', () => {
  it.each(fixtures)('replays $name with captured cell geometry and whole paths', async fixture => {
    const terminal = await output(fixture.raw, fixture.cols)
    const provider = new FilePathLinkProvider(terminal, vi.fn())
    for (const [index, expected] of fixture.rows.entries()) {
      const row = terminal.buffer.active.getLine(index)!
      expect(row.translateToString(true)).toBe(expected.text)
      expect(row.isWrapped).toBe(expected.isWrapped)
      let filled = 0
      for (let col = 0; col < fixture.cols; col++) {
        const cell = row.getCell(col)!
        if (cell.getChars().trim()) {
          filled = col + cell.getWidth()
        }
      }
      expect(filled).toBe(expected.lastFilled)
      expect(row.translateToString(true).match(/^ */)![0]).toHaveLength(expected.indent)
    }
    const proseEnd = fixture.rows.findIndex(row => row.text.includes('ACPClient.swift')) + 1
    for (let row = 1; row <= proseEnd; row++) {
      expect(provider.getLinks(row)[0]?.target).toMatchObject({ kind: 'file', path, line: 2963 })
    }
    const listStart = fixture.rows.findIndex(row => row.text.includes('LIST_BEGIN'))
    const pathStart =
      fixture.rows.findIndex((row, index) => index >= listStart && row.text.includes('Sources/')) +
      1
    const pathEnd = fixture.rows.findLastIndex(row => row.text.includes('ACPClient.swift')) + 1
    if (fixture.name === 'codex-60') {
      // Codex word-wraps after a slash at column 40/60; edge evidence is absent.
      expect(provider.getLinks(pathEnd)[0]?.target).toMatchObject({
        path: 'ACPClient.swift',
        line: 2963,
      })
    } else {
      for (let row = pathStart; row <= pathEnd; row++) {
        expect(provider.getLinks(row)[0]?.target).toMatchObject({ kind: 'file', path, line: 2963 })
      }
    }
  })

  it('joins the screenshot-shaped CJK list and retains the clicked fragment', async () => {
    const terminal = await output('- 说明（S\r\n  ources/ACPClient.swift:2963）。', 10)
    // Use enough columns for the continuation to soft-wrap; only the first break is hard.
    const provider = new FilePathLinkProvider(terminal, vi.fn())
    const upper = provider.getLinks(1)[0]!
    const lower = provider.getLinks(2)[0]!
    expect(upper?.target).toMatchObject({ path: 'Sources/ACPClient.swift', line: 2963 })
    expect(lower?.target).toMatchObject({
      path: 'Sources/ACPClient.swift',
      line: 2963,
      fallback: { kind: 'file', rawTarget: 'ources/ACPClient.swift', line: 2963 },
    })
    expect(upper?.range).toEqual(lower?.range)
    expect(upper?.range.start).toEqual({ x: 9, y: 1 })
  })

  it.each(['./src/', '- 说明（S'])(
    'keeps a non-edge-filled upper row separate: %s',
    async upper => {
      const terminal = await output(`${upper}\r\n  ources/ACPClient.swift:2963）。`, 80)
      expect(new FilePathLinkProvider(terminal, vi.fn()).getLinks(2)[0]?.target).toEqual({
        kind: 'file',
        path: 'ources/ACPClient.swift',
        line: 2963,
      })
    },
  )

  it('joins a three-row path, including one empty cell before a wide character', async () => {
    const terminal = await output('src/abc\r\n  中文/\r\n  a.ts:3', 8)
    const provider = new FilePathLinkProvider(terminal, vi.fn())
    for (const row of [1, 2, 3]) {
      expect(provider.getLinks(row)[0]).toMatchObject({
        target: { path: 'src/abc中文/a.ts', line: 3 },
        range: { start: { x: 1, y: 1 }, end: { x: 8, y: 3 } },
      })
    }
  })

  it.each([1, 2, 3])('invalidates on a change to joined row %s', async row => {
    const terminal = await output('src/abc\r\n  中文/\r\n  a.ts:3', 8)
    const link = new FilePathLinkProvider(terminal, vi.fn()).getLinks(2)[0]!
    expect(isTerminalLinkSnapshotCurrent(terminal, link.snapshot)).toBe(true)
    await new Promise<void>(resolve => terminal.write(`\x1b[${row};1HX`, resolve))
    expect(isTerminalLinkSnapshotCurrent(terminal, link.snapshot)).toBe(false)
  })

  it('does not join URLs even when a hard newline has edge evidence', async () => {
    const terminal = await output('https://host/a\r\n  src/b.ts', 14)
    const urls = new UrlLinkProvider(terminal, vi.fn())
    expect(urls.getLinks(1)[0]?.target).toEqual({ kind: 'url', uri: 'https://host/a' })
    expect(urls.getLinks(2)).toEqual([])
    expect(new FilePathLinkProvider(terminal, vi.fn()).getLinks(2)[0]?.target).toEqual({
      kind: 'file',
      path: 'src/b.ts',
    })
  })

  it('charges skipped continuation indentation to the character budget', async () => {
    const text = [
      'a'.repeat(199) + '/',
      ...Array.from({ length: 101 }, () => ' '.repeat(199) + 'b'),
    ].join('\r\n')
    const terminal = await output(text, 200)
    expect(new FilePathLinkProvider(terminal, vi.fn()).getLinks(1)).toEqual([])
  })

  it.each([201, 110])(
    "keeps each row's own links when a hard-wrap chain exceeds the row/character budget: %s",
    async rows => {
      // A join across hard newlines is a guess; when it cannot be completed the rows keep exactly
      // the links they had without joining, instead of losing every link.
      const cols = rows === 201 ? 8 : 200
      const row = `a/${'b'.repeat(cols - 2)}`
      const terminal = await output(Array.from({ length: rows }, () => row).join('\r\n'), cols)
      const provider = new FilePathLinkProvider(terminal, vi.fn())
      for (const line of [1, 100]) {
        const links = provider.getLinks(line)
        expect(links.map(link => link.target)).toEqual([{ kind: 'file', path: row }])
        expect(links[0].range).toEqual({ start: { x: 1, y: line }, end: { x: cols, y: line } })
      }
    },
  )
})
