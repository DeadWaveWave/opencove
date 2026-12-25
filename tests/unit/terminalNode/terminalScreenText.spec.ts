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

  it('a result stays when only its end is a hint, and a call of two rows is one', () => {
    expect(
      read(`
⏺ Read(src/theme.ts)
  ⎿  Read 96 lines (ctrl+o to expand)
     (ctrl+b to run in background)

⏺ Read 3 files (ctrl+o to expand)
`).lines,
    ).toEqual(['Read(src/theme.ts)', '  Read 96 lines'])
    expect(
      read(`
• Ran pnpm exec vitest run src/export/svg.spec.ts
  │ --reporter verbose
  │ --bail 1
  └ ✓ 9 passed (63ms)
`).lines,
    ).toEqual([
      'Ran pnpm exec vitest run …/svg.spec.ts --reporter verbose --bail 1',
      '  ✓ 9 passed (63ms)',
    ])
  })

  it('what stood in the shell before the agent started is not the agent', () => {
    expect(
      read(`
dev@box:~/lumen$ claude
 ▐▛███▜▌   Claude Code v2.1.31
▝▜█████▛▘  Opus · Claude Max

❯ Fix the flicker after a restart

⏺ Two tests still fail.

dev@box:~/lumen$ codex
╭────────────────────────────────────╮
│ >_ OpenAI Codex (v0.98.0)          │
│ model:     gpt-5.6-codex high      │
╰────────────────────────────────────╯

› Export as SVG

• Looking at the layers.

› Describe a task

  gpt-5.6-codex high · 78% left · ~/dev/lumen
`).lines,
    ).toEqual(['› Export as SVG', 'Looking at the layers.'])
  })

  it('a draft of several rows is not sent yet', () => {
    expect(
      read(`
› Export as SVG

• Done.

› Now the same for PDF, with the fonts
  embedded, and compare the size
  > with the old export

  gpt-5.6-codex high · 78% left · ~/dev/lumen
`).lines,
    ).toEqual(['› Export as SVG', 'Done.'])
    expect(
      read(`
⏺ Done.

────────────────────────────────────────
❯ Now the same for PDF
  > with the fonts embedded
────────────────────────────────────────
  ⏵⏵ accept edits on (shift+tab to cycle)
`).lines,
    ).toEqual(['Done.'])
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

  it('an edit question whose code stands between dashed rules', () => {
    expect(
      read(`
⏺ The colours are ready.

────────────────────────────────────────
 Edit file
 src/theme.ts
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 97 - const accent = 'red'
 97 + const accent = 'blue'
╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌
 Do you want to make this edit to theme.ts?
 ❯ 1. Yes
   2. No
`),
    ).toMatchObject({
      dialog: { text: 'Do you want to make this edit to theme.ts?\nEdit file\nsrc/theme.ts' },
      dialogAt: 1,
    })
  })

  it('a question without a border is about its last row, not about what stands above it', () => {
    expect(
      read(`
╭──────────────────────────────────────╮
│ A note of the agent                  │
╰──────────────────────────────────────╯
• Two libraries can do it.

  Which one should I use?

› 1. date-fns
  2. dayjs
`).dialog,
    ).toEqual({ text: 'Which one should I use?', options: ['date-fns', 'dayjs'] })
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

  describe('a command of more than one row', () => {
    const ask = (rows: string) =>
      read(`
────────────────────────────────────────
 Bash command

${rows}

 Do you want to proceed?
 ❯ 1. Yes
   2. No
`).dialog?.text?.split('\n')

    it('is one again where the width of the dialog broke it', () => {
      expect(
        ask(`   cd packages/canvas/src && git add
   -A && git push --force origin main
   Publish the branch`),
      ).toEqual([
        'cd packages/canvas/src && git add -A && git push --force origin main',
        'Publish the branch',
      ])
      // Also where it leaves less room on the right than on the left.
      expect(
        ask(`   cd packages/canvas/src && pnpm build
   && rm -rf dist/old
   Build the canvas`),
      ).toEqual(['cd packages/canvas/src && pnpm build && rm -rf dist/old', 'Build the canvas'])
      // A word that is wider than the dialog is cut in the middle.
      expect(
        ask(`   curl
   https://example.com/releases/v2/in
   stall.sh
   Fetch the installer`),
      ).toEqual(['curl https://example.com/releases/v2/install.sh', 'Fetch the installer'])
      // The row is full, so the space went to the next one.
      expect(
        ask(`   git push --force origin feat/build
    && pnpm release
   发布到生产环境，然后清理旧的构建产
   物和缓存`),
      ).toEqual([
        'git push --force origin feat/build && pnpm release',
        '发布到生产环境，然后清理旧的构建产物和缓存',
      ])
    })

    it('says so where its first row is not all of it', () => {
      expect(
        ask(`   ssh box <<'EOF'
   uptime
   rm -rf /srv/old
   EOF
   Clean up the server`),
      ).toEqual(["ssh box <<'EOF' …", 'uptime', 'rm -rf /srv/old', 'EOF', 'Clean up the server'])
      expect(
        ask(`   cd /repo
   NODE_ENV=production pnpm build`),
      ).toEqual(['cd /repo …', 'NODE_ENV=production pnpm build'])
      const long = ask(Array.from({ length: 30 }, (_, row) => `   echo ${row}`).join('\n'))
      expect(long).toHaveLength(20)
      expect([long?.[0], long?.at(-1)]).toEqual(['echo 0 …', 'echo 19 …'])
    })

    it('is whole when a note of the program follows it', () => {
      expect(
        ask(`   pnpm release --dry-run
   Dry-run the release

 This command requires approval`),
      ).toEqual(['pnpm release --dry-run', 'Dry-run the release', 'This command requires approval'])
      expect(
        ask(`   ssh box <<'EOF'

   rm -rf /srv/old
   EOF

 This command requires approval`)?.[0],
      ).toBe("ssh box <<'EOF' …")
    })

    it('keeps a row that looks like a hint of the program', () => {
      expect(ask(`   echo "ctrl+c to stop" && ./serve\n   Serve the build`)).toEqual([
        'echo "ctrl+c to stop" && ./serve',
        'Serve the build',
      ])
    })

    it('is nothing where its start has scrolled away', () => {
      const { dialog, dialogAt } = read(`
   rm -rf /srv/old
   EOF
   Clean up the server

 Do you want to proceed?
 ❯ 1. Yes
   2. No
`)
      expect(dialog).toEqual({ text: null, options: ['Yes', 'No'] })
      expect(dialogAt).toBe(0)
    })
  })

  it('a Codex approval of several rows says so, whatever the reason for it asks', () => {
    expect(
      read(`
  Would you like to run the following command?

  Reason: May I remove the old build?

  $ cd packages/canvas
  rm -rf dist

› 1. Yes, proceed (y)
  2. No, and tell Codex what to do differently (esc)
`).dialog?.text,
    ).toBe('cd packages/canvas …\nrm -rf dist\nReason: May I remove the old build?')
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
`).dialog,
    ).toEqual({
      text: 'pnpm bench camera --compare',
      options: [
        'Yes, proceed',
        "Yes, and don't ask again for commands that start with `pnpm bench`",
        'No, and tell Codex what to do differently',
      ],
    })
  })

  it('a Codex approval names the command before the reason for it', () => {
    expect(
      read(`
• 先装依赖。

  Would you like to run the following command?

  Reason: the registry is outside the sandbox

  $ pnpm install

› 1. Yes, proceed (y)
  2. No, and tell Codex what to do differently (esc)
`).dialog?.text,
    ).toBe('pnpm install\nReason: the registry is outside the sandbox')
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
