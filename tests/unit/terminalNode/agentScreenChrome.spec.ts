import { describe, expect, it } from 'vitest'
import { readAgentScreenChrome } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/agentScreenChrome'

const read = (screen: string) => readAgentScreenChrome(screen.split('\n').slice(1, -1))

describe('what an agent program prints around the work', () => {
  it('Claude Code: the model in its header, the tokens in its spinner', () => {
    expect(
      read(`
 ▐▛███▜▌   Claude Code v2.1.31
▝▜█████▛▘  Opus 4.6 · Claude Max
  ▘▘ ▝▝    ~/dev/lumen

❯ 修掉重启后的闪烁

✻ Harmonizing… (1m 12s · ↓ 2.1k tokens · esc to interrupt)

────────────────────────────────────────
❯
────────────────────────────────────────
  ⏵⏵ accept edits on (shift+tab to cycle)     Context left until auto-compact: 8%
`),
    ).toEqual({ model: 'Opus 4.6', tokens: '2.1k', contextLeft: 8 })
  })

  it('Claude Code with a boxed header', () => {
    expect(
      read(`
╭─── Claude Code v2.0.14 ─────────────────────────────────╮
│                          │ Tips for getting started     │
│       Welcome back!      │ Run /init to create a file   │
│          ▐▛███▜▌         │ ──────────────────────────── │
│ Sonnet 4.5 · API Usage Billing │ No recent activity     │
│        ~/dev/lumen       │                              │
╰─────────────────────────────────────────────────────────╯
`)?.model,
    ).toBe('Sonnet 4.5')
  })

  it('Codex: the model in its header and its status bar, and the context that is left', () => {
    expect(
      read(`
╭────────────────────────────────────────────╮
│ >_ OpenAI Codex (v0.98.0)                  │
│                                            │
│ model:     gpt-5.6-codex high   /model to change │
│ directory: ~/dev/lumen                     │
╰────────────────────────────────────────────╯

› 导出 SVG

• Working (42s • esc to interrupt)

› 描述任务，或输入 @ 引用文件

  ? for shortcuts                                 37% context left
`),
    ).toEqual({ model: 'gpt-5.6-codex', tokens: null, contextLeft: 37 })
    expect(
      read(`
• Ran pnpm test

› 描述任务，或输入 @ 引用文件

  gpt-5.6-codex high · 78% left · ~/dev/lumen
`),
    ).toEqual({ model: 'gpt-5.6-codex', tokens: null, contextLeft: 78 })
  })

  it.each([
    ['gpt-5.6-codex · ~/dev/lumen', { model: 'gpt-5.6-codex', tokens: null, contextLeft: null }],
    ['o3 · 90% left · ~/dev/lumen', { model: 'o3', tokens: null, contextLeft: 90 }],
    ['qwen3-coder medium · /srv/app', { model: 'qwen3-coder', tokens: null, contextLeft: null }],
    // Claude Code shows a status line of your own there: a branch is not a model.
    ['feature-2 · ~/dev/lumen', null],
    ['release-1.2 · 64% left · ~/dev/lumen', null],
  ])('reads "%s" under the input box as %j', (bar, chrome) => {
    expect(readAgentScreenChrome(['────────', '❯', '────────', `  ${bar}`])).toEqual(chrome)
  })

  it.each([
    ['Context low (12% remaining) · /compact to free up space', 12],
    ['8% until auto-compact', 8],
    ['Context left until auto-compact: 8%', 8],
    ['88% context used', 12],
    ['100% context left', 100],
    ['120% context used', null],
  ])('reads "%s" as %s percent left', (meter, contextLeft) => {
    const chrome = readAgentScreenChrome(['────────', '❯', '────────', `  ? for help    ${meter}`])
    expect(chrome?.contextLeft ?? null).toBe(contextLeft)
  })

  it('believes the bar under the input box, not the text above it', () => {
    expect(
      read(`
• The last run stopped at 12% context left, so I split the work.

› 描述任务，或输入 @ 引用文件

  gpt-5.6-codex high · 78% left · ~/dev/lumen
`)?.contextLeft,
    ).toBe(78)
  })

  it('takes no sentence for a header', () => {
    expect(
      read(`
⏺ Claude Code v2.1.31
  Opus 3 · Claude Max was the plan before
`),
    ).toBeNull()
  })

  it('takes none of it from what the agent writes', () => {
    expect(
      read(`
⏺ Codex says "12% context left" when it runs low, and Claude prints ↓ 3k tokens.

  model: gpt-4 is what the old config says
  Opus 3 · Claude Max was the plan before
  5h limit: 40% left · resets 14:05

⏺ Bash(cat notes.txt)
  ⎿  Haiku 3 · Claude API
     nothing else

────────────────────────────────────────
❯
────────────────────────────────────────
`),
    ).toBeNull()
  })

  it('has no model yet while Codex is loading it', () => {
    expect(
      read(`
│ >_ OpenAI Codex (v0.98.0)          │
│ model:     loading   /model to change │
╰────────────────────────────────────╯
`),
    ).toEqual({ model: '', tokens: null, contextLeft: null })
  })
})
