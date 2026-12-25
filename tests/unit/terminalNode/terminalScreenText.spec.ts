import { describe, expect, it } from 'vitest'
import { summarizeTerminalScreen } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalScreenText'

function read(screen: string, options: { isAgent?: boolean; cursorRow?: number } = {}) {
  const rows = screen
    .split('\n')
    .slice(1, -1)
    .map(text => ({ text, wrapped: false }))
  return summarizeTerminalScreen(rows, {
    isAgent: options.isAgent ?? true,
    cursorRow: options.cursorRow ?? rows.length - 1,
  })
}

describe('an agent screen', () => {
  it('Claude at work: keeps what it did, drops logo, spinner, input box and hints', () => {
    const { lines, dialog } = read(`
 ▐▛███▜▌   Claude Code v2.1.31
▝▜█████▛▘  Opus · Claude Max
  ▘▘ ▝▝    ~/dev/lumen

❯ 修掉重启后的闪烁

⏺ 回归测试已经能抓住旧行为。

⏺ Bash(pnpm test handoff --run)
  ⎿  ✓ 19 passed (141ms)

⏺ Update(tests/terminal/handoff.spec.ts)
  ⎿  Added 2 lines, removed 0 lines
       97 + it('keeps the placeholder', async () => {
       98 +   const { frames } = await restore()

✻ Harmonizing… (1m 12s · ↓ 2.1k tokens · esc to interrupt)

────────────────────────────────────────
❯ fix the test 1. first
────────────────────────────────────────
  ⏵⏵ accept edits on (shift+tab to cycle)
`)
    expect(dialog).toBeNull()
    expect(lines).toEqual([
      '❯ 修掉重启后的闪烁',
      '回归测试已经能抓住旧行为。',
      'Bash(pnpm test handoff --run)',
      '  ✓ 19 passed (141ms)',
      'Update(…/handoff.spec.ts)',
      '  Added 2 lines, removed 0 lines',
    ])
  })

  it('an edit is its file and its size: every line of the code is left out', () => {
    expect(
      read(`
⏺ Update(src/terminal/handoff.ts)
  ⎿  Added 3 lines, removed 1 line
       41   const frame = await nextFrame()
       42 - placeholder.remove()
       42 + if (frame.committed && frame.rows === session.rows && frame.cols ===
            session.cols) {
       43 +   placeholder.remove()
       44 + }
       45
       46   publish(session.id)

⏺ 首帧提交后才移除占位。
`).lines,
    ).toEqual(['Update(…/handoff.ts)', '  Added 3 lines, removed 1 line', '首帧提交后才移除占位。'])
    expect(
      read(`
• Edited src/export/svg.ts (+1 -1)
    77 -  return groups.map(renderGroup)
    77 +  for (const group of groups) yield renderGroup(group)
    ⋮
   120    }

• Ran pnpm bench export
`).lines,
    ).toEqual(['Edited …/svg.ts (+1 -1)', 'Ran pnpm bench export'])
  })

  it('rows of numbers are only a diff where a line was changed', () => {
    expect(
      read(`
⏺ Bash(ps)
  ⎿  4120   38.0  node vite
     4157   12.0  postgres
`).lines,
    ).toEqual(['Bash(ps)', '  4120   38.0  node vite', '  4157   12.0  postgres'])
  })

  it('Claude with a boxed input and a finished turn', () => {
    expect(
      read(`
● Done. All 200 tests pass.

✻ Worked for 3m 12s

╭──────────────────────────────────────╮
│ >                                    │
╰──────────────────────────────────────╯
  ? for shortcuts
`).lines,
    ).toEqual(['Done. All 200 tests pass.'])
  })

  it('Codex at work: drops its banner, input row and status bar', () => {
    expect(
      read(`
╭────────────────────────────────────╮
│ >_ OpenAI Codex (v0.98.0)          │
│                                    │
│ model:     gpt-5.6-codex high      │
╰────────────────────────────────────╯

› 导出 SVG

• Ran pnpm bench export --layers 10000
  └ svg   1.38s
    heap  64 MB

• Working (42s • esc to interrupt)


› 描述任务，或输入 @ 引用文件

  gpt-5.6-codex high · 78% left · ~/dev/lumen
`).lines,
    ).toEqual([
      '› 导出 SVG',
      'Ran pnpm bench export --layers 10000',
      '  svg   1.38s',
      '  heap  64 MB',
    ])
  })

  it('a permission question of Claude: the command and the answers', () => {
    const { lines, dialog } = read(`
⏺ 清单里 6 项已完成 5 项。

────────────────────────────────────────
 Bash command

   pnpm release --dry-run
   Dry-run the release

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for pnpm release commands in
      /home/dev/lumen
   3. No

 Esc to cancel · Tab to amend · ctrl+e to explain
`)
    expect(dialog).toEqual({
      text: 'pnpm release --dry-run\nDry-run the release',
      options: [
        'Yes',
        "Yes, and don't ask again for pnpm release commands in /home/dev/lumen",
        'No',
      ],
    })
    expect(lines).toContain('  pnpm release --dry-run')
    expect(lines.at(-1)).toBe('  3. No')
  })

  it('an edit question names the file first', () => {
    expect(
      read(`
╭──────────────────────────────────────╮
│ Edit file                            │
│ src/theme.ts                         │
│ Do you want to make this edit to     │
│ ❯ 1. Yes                             │
│   2. Yes, allow all edits (shift+tab)│
│   3. No (esc)                        │
╰──────────────────────────────────────╯
`).dialog,
    ).toEqual({
      text: 'Edit file\nsrc/theme.ts\nDo you want to make this edit to',
      options: ['Yes', 'Yes, allow all edits', 'No'],
    })
  })

  it('a command to approve keeps every character of its paths', () => {
    expect(
      read(`
────────────────────────────────────────
 Bash command

   rm -rf build/cache/v1/index.db

 Do you want to proceed?
 ❯ 1. Yes
   2. No
`).dialog?.text,
    ).toBe('rm -rf build/cache/v1/index.db')
  })

  it('a Codex approval, with the second answer selected', () => {
    expect(
      read(`
• 建议先跑一次对比基准再合并。

  Would you like to run the following command?

  $ pnpm bench camera --compare

  1. Yes, proceed (y)
› 2. Yes, and don't ask again for commands that start with \`pnpm bench\` (p)
  3. No, and tell Codex what to do differently (esc)

  Press enter to confirm or esc to cancel
`).dialog?.options,
    ).toEqual([
      'Yes, proceed',
      "Yes, and don't ask again for commands that start with `pnpm bench`",
      'No, and tell Codex what to do differently',
    ])
  })

  it('a numbered list in a reply is not a question', () => {
    expect(
      read(`
⏺ 两个问题：
  1. 属性值没有转义
  2. 空分组也会写出

────────────────────────────────────────
❯
────────────────────────────────────────
`),
    ).toEqual({
      dialog: null,
      lines: ['两个问题：', '  1. 属性值没有转义', '  2. 空分组也会写出'],
    })
  })
})

describe('a shell screen', () => {
  const readShell = (screen: string, cursorRow?: number) =>
    read(screen, { isAgent: false, cursorRow }).lines

  it('vitest: results stay, the key help goes', () => {
    expect(
      readShell(`
 ✓ tests/theme/contrast.spec.ts (64 tests) 88ms

 Test Files  7 passed (7)
      Tests  200 passed (200)

 PASS  Waiting for file changes...
       press h to show help, press q to quit
`),
    ).toEqual([
      ' ✓ …/contrast.spec.ts (64 tests) 88ms',
      ' Test Files  7 passed (7)',
      '      Tests  200 passed (200)',
      ' PASS  Waiting for file changes...',
    ])
  })

  it('a log says what happened, without the clock', () => {
    expect(
      readShell(`
20:13:14 [vite] hmr update /src/app/Shell.tsx
2026-12-24T20:13:14.120Z warn slow query
[8:13:14 PM] Found 0 errors
20:13:14
`),
    ).toEqual(['[vite] hmr update …/Shell.tsx', 'warn slow query', 'Found 0 errors', '20:13:14'])
  })

  it('an empty prompt says nothing, a typed command does', () => {
    expect(
      readShell(`
lumen ❯ git status
nothing to commit
lumen ❯
`),
    ).toEqual(['lumen ❯ git status', 'nothing to commit'])
    expect(
      readShell(`
user@host:~/dev$ git push
`),
    ).toEqual(['user@host:~/dev$ git push'])
    expect(
      readShell(`
user@host:~/dev$
`),
    ).toEqual([])
  })

  it('a progress line under the cursor is not a prompt', () => {
    expect(
      readShell(`
Downloading 42%
`),
    ).toEqual(['Downloading 42%'])
  })

  it('htop keeps its meters and drops the function keys', () => {
    expect(
      readShell(
        `
  0[|||||||||||||      38%]
  PID USER   CPU%  Command
 4120 dev    38.0  node vite
F1Help  F2Setup F3Search
`,
        0,
      ),
    ).toEqual([
      '  0[|||||||||||||      38%]',
      '  PID USER   CPU%  Command',
      ' 4120 dev    38.0  node vite',
    ])
  })

  it('joins what the terminal wrapped, not what the program broke', () => {
    const { lines } = summarizeTerminalScreen(
      [
        { text: 'src/export/pdf.ts:88:17 - er', wrapped: false },
        { text: 'ror TS2345', wrapped: true },
        { text: 'Found 1 error', wrapped: false },
      ],
      { isAgent: false, cursorRow: 2 },
    )
    expect(lines).toEqual(['…/pdf.ts:88:17 - error TS2345', 'Found 1 error'])
  })

  it.each([
    ['clear; node /home/dev/lumen/term.mjs dev', 'clear; node …/term.mjs dev'],
    ['at run (~/lumen/src/app.ts:10:5)', 'at run (…/app.ts:10:5)'],
    ['../../docs/ui/fonts.md', '…/fonts.md'],
    ['C:\\dev\\lumen\\src\\a.ts(3,1): error', '…/a.ts(3,1): error'],
    ['见docs/ui/fonts.md 和 src/a/b.ts', '见…/fonts.md 和 …/b.ts'],
    // A name that many directories have says nothing without its own.
    ['hmr update /src/panels/layers/index.tsx', 'hmr update …/layers/index.tsx'],
    ['app/users/page.tsx, app/teams/page.tsx', '…/users/page.tsx, …/teams/page.tsx'],
    ['src/index.ts', 'src/index.ts'],
    ['src/panels/indexer.ts', '…/indexer.ts'],
    // One directory is as short as the mark that would stand for it.
    ['src/app.ts', 'src/app.ts'],
    ['cd ~/dev/lumen/packages', 'cd ~/dev/lumen/packages'],
    ['GET  /v1/scenes/8f2c        200  12ms', 'GET  /v1/scenes/8f2c        200  12ms'],
    ['https://example.com/a/b/c.html', 'https://example.com/a/b/c.html'],
    ['Local: http://127.0.0.1:5173/', 'Local: http://127.0.0.1:5173/'],
    ['2026/12/24 12.5 MB/s', '2026/12/24 12.5 MB/s'],
  ])('%s names its file without the way to it', (row, line) => {
    expect(readShell(`\n${row}\n`, 5)).toEqual([line])
  })
})
