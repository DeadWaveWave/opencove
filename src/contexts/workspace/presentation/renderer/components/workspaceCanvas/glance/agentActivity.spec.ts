import { describe, expect, it } from 'vitest'
import { summarizeTerminalScreen } from '../../terminalNode/terminalScreenText'
import {
  followAgentActivity,
  isActivityKnown,
  planSegments,
  readAgentActivity,
  readStatements,
  type AgentActivity,
} from './agentActivity'

/** From the rows of a real screen, as the card gets them. */
function read(screen: string): AgentActivity {
  const rows = screen
    .split('\n')
    .slice(1, -1)
    .map(text => ({ text, wrapped: false }))
  return readAgentActivity(
    summarizeTerminalScreen(rows, { isAgent: true, cursorRow: rows.length - 1 }),
  )
}

const texts = (activity: AgentActivity) =>
  activity.actions.map(action => `${action.kind} ${action.text}`)
const results = (screen: string) =>
  read(screen).actions.map(({ text, result }) => `${text}: ${result}`)

describe('the screen of Claude Code', () => {
  it('has a plan, the calls it made and what it said', () => {
    const activity = read(`
❯ 重启后终端会闪一下再出现内容，修掉它。

⏺ 原因找到了：placeholder 在首帧提交前就被移除，中间有
  一帧是空的。

⏺ Update(src/terminal/handoff.ts)
  ⎿  Added 3 lines, removed 1 line
       41   const frame = await nextFrame()
       42 - placeholder.remove()
       42 + if (frame.committed) {

⏺ Bash(cd /repo && CI=1 pnpm test handoff 2>&1 | tail -40)
  ⎿  ✓ 18 passed (129ms)

⏺ Update Todos
  ⎿  ☒ 定位空白帧的来源
     ☒ 首帧提交后再移除 placeholder
     ☐ 补一条恢复回归测试
     ☐ 在 0.5 倍缩放下复测

✻ Harmonizing… (42s · ↓ 2.1k tokens · esc to interrupt)
`)
    expect(activity.plan).toEqual([
      { state: 'done', text: '定位空白帧的来源' },
      { state: 'done', text: '首帧提交后再移除 placeholder' },
      { state: 'current', text: '补一条恢复回归测试' },
      { state: 'open', text: '在 0.5 倍缩放下复测' },
    ])
    expect(activity.actions).toEqual([
      { kind: 'run', text: 'pnpm test handoff', change: null, result: '18 passed' },
      { kind: 'edit', text: 'handoff.ts', change: { added: 3, removed: 1 }, result: null },
    ])
    expect(activity.said).toEqual([
      '原因找到了：placeholder 在首帧提交前就被移除，中间有一帧是空的。',
    ])
    expect(activity.asked).toBe('重启后终端会闪一下再出现内容，修掉它。')
  })

  it('marks the step under way itself, and counts the steps it leaves out', () => {
    const { plan } = read(`
⏺ Read(src/a.ts)
  ⎿  Read 4 lines

✻ Weaving… (3s · esc to interrupt)
  ⎿  ◻ Write the migration
     ◼ Measure the slow query
       on the copy of the database
     ✔ Reproduce it
      … +2 pending, 1 completed
`)
    expect(plan?.map(step => step.state)).toEqual([
      'open',
      'current',
      'done',
      'open',
      'open',
      'done',
    ])
    expect(plan?.[1]?.text).toBe('Measure the slow query on the copy of the database')
  })

  it('knows its tools, also where a long call is wrapped', () => {
    expect(
      texts(
        read(`
⏺ Read(src/app/index.ts)
⏺ Search(pattern: "placeholder", path: "src/terminal")
⏺ Fetch(https://www.example.com/docs/page)
⏺ github - create_issue (MCP)(title: "Flicker (again)")
`),
      ),
    ).toEqual([
      'tool github - create_issue',
      'web example.com',
      'search placeholder',
      'read app/index.ts',
    ])
    expect(
      texts(
        read(`
⏺ Bash(git diff main...feat/vector-export --stat -- src/export
      src/canvas)
  ⎿  8 files changed
`),
      ),
    ).toEqual(['run git diff main...feat/vector-export --stat -- src/export src/canvas'])
  })

  it('knows a call also by a bracket that only stands in its pattern', () => {
    const activity = read(`
⏺ Search(pattern: "useEffect\\(", path: "src/terminal")
  ⎿  Found 3 files

⏺ Bash(grep -rn "useEffect(" src)
  ⎿  src/a.ts:4:  useEffect(() => {
`)
    expect(texts(activity)).toEqual(['run grep -rn "useEffect(" src', 'search useEffect\\('])
    expect(activity.said).toEqual([])
  })

  it('says what came out of each call, from the first rows under it', () => {
    expect(
      results(`
⏺ Read(src/terminal/handoff.ts)
  ⎿  Read 96 lines (ctrl+o to expand)

⏺ Search(pattern: "placeholder", path: "src/terminal")
  ⎿  Found 3 files (ctrl+o to expand)

⏺ Bash(pnpm lint)
  ⎿  (No output)

⏺ Bash(pnpm test handoff --run)
  ⎿  Error: Exit code 1
     ✗ tests/terminal/handoff.spec.ts
     … +40 lines (ctrl+o to expand)

⏺ Bash(git diff main...feat/vector-export --stat -- src/export
      src/canvas)
  ⎿  8 files changed

⏺ Task(Find every caller of restore)
  ⎿  Done (12 tool uses · 34.5k tokens · 1m 2s)

⏺ Bash(pnpm exec vitest run)
  ⎿  Running…
`),
    ).toEqual([
      'pnpm exec vitest run: null',
      'Find every caller of restore: 12 tool uses',
      'git diff main...feat/vector-export --stat -- src/export src/canvas: 8 files',
      'pnpm test handoff --run: exit 1',
      'pnpm lint: null',
      'placeholder: 3 files',
    ])
  })

  it('a call that runs again has no result yet, whatever it said before', () => {
    expect(
      results(`
⏺ Bash(pnpm test)
  ⎿  ✓ 18 passed (129ms)

⏺ Bash(pnpm test)
  ⎿  Running…
`),
    ).toEqual(['pnpm test: null'])
  })

  it('an output that goes on out of sight has no result', () => {
    expect(
      results(`
⏺ Bash(pnpm test)
  ⎿
      RUN  v3.2.4 /repo

     … +12 lines (ctrl+o to expand)
`),
    ).toEqual(['pnpm test: null'])
  })

  it('a list belongs to the answer above it', () => {
    expect(
      read(`
⏺ Bash(pnpm bench camera)
  ⎿  p95 frame 6.1ms  (-38%)

⏺ 两个问题，都在 svg.ts：

  1. 第 48 行：属性值没有转义，图层名含引号时会输出损坏
     的 SVG
  2. 第 77 行：空分组也会写出 <g>

⏺ 其余没有问题。

✻ Worked for 1m 26s
`).said,
    ).toEqual([
      '两个问题，都在 svg.ts：',
      '1. 第 48 行：属性值没有转义，图层名含引号时会输出损坏的 SVG',
      '2. 第 77 行：空分组也会写出 <g>',
      '其余没有问题。',
    ])
  })

  it('what stands in a question is not something it said', () => {
    const activity = read(`
⏺ 清单里 6 项已完成 5 项。剩下的 dry-run 不会上传。

────────────────────────────────────────
 Bash command

   pnpm release --dry-run
   打包并校验三个平台的产物

 Do you want to proceed?
 ❯ 1. Yes
   2. Yes, and don't ask again for pnpm release
   3. No, and tell Claude what to do differently

 Esc to cancel · Tab to amend
`)
    expect(activity.said).toEqual(['清单里 6 项已完成 5 项。剩下的 dry-run 不会上传。'])
    expect(activity.actions).toEqual([])
    const wrapped = read(`
⏺ The branch is ready.

────────────────────────────────────────
 Bash command

   cd packages/canvas/src && git add
   -A && git push --force origin main
   Publish the branch

 Do you want to proceed?
 ❯ 1. Yes
   2. No
`)
    expect(wrapped.said).toEqual(['The branch is ready.'])
  })
})

describe('the screen of Codex', () => {
  it('has a plan, the calls it made and what it said', () => {
    const activity = read(`
› 实现 SVG 导出

• Updated Plan
  └ 先收集，再写出
    ✔ 收集场景并展平变换
    ✔ 文本输出为 <text>
    □ 合并相同样式的路径
    □ 对 1 万图层做基准

• Explored
  └ Read useCamera.ts, wheelGestures.ts
    Search deltaMode in src/canvas

• Edited src/export/svg.ts (+4 -0)
    12 +export function toSvg(paths: VectorPath[]) {

• Ran pnpm bench export --layers 10000
  └ svg   1.42s
    heap  212 MB

• 1.42 秒，达标。内存峰值偏高，改成流式写出。

• Working (42s • esc to interrupt)
`)
    expect(activity.plan?.map(step => step.state)).toEqual(['done', 'done', 'current', 'open'])
    expect(activity.actions).toEqual([
      { kind: 'run', text: 'pnpm bench export --layers 10000', change: null, result: '1.42s' },
      { kind: 'edit', text: 'svg.ts', change: { added: 4, removed: 0 }, result: null },
      { kind: 'search', text: 'deltaMode', change: null, result: null },
    ])
    expect(activity.said).toEqual(['1.42 秒，达标。内存峰值偏高，改成流式写出。'])
  })

  it('says what came out of each command, also under one that takes two rows', () => {
    const screen = `
• Ran git status --short
  └ (no output)

• Ran pnpm test export
  └ ✓ 9 passed (63ms)

• Ran cd packages/canvas && pnpm exec vitest run src/export/svg.spec.ts
  │ --reporter verbose
  └  Test Files  1 passed (1)
          Tests  9 passed (9)
    … +4 lines

• Searched the web for svg text layout
`
    expect(results(screen)).toEqual([
      'pnpm exec vitest run …/svg.spec.ts --reporter verbose: 9 passed',
      'pnpm test export: 9 passed',
      'git status --short: null',
    ])
    expect(read(screen).said).not.toContain('--reporter verbose')
  })

  it('knows a search by its quotes or by its results', () => {
    expect(
      texts(
        read(`
• Searched the web for "svg text layout"

• Searched for "deltaMode"

• Searched the web for wheel events
  └ 12 results
`),
      ),
    ).toEqual(['web wheel events', 'search deltaMode', 'web svg text layout'])
  })

  it('names the files of a larger edit', () => {
    expect(
      texts(
        read(`
• Edited 2 files (+10 -3)
  └ src/export/svg.ts (+8 -3)
  └ src/export/pdf.ts (+2 -0)
`),
      ),
    ).toEqual(['edit svg.ts, pdf.ts'])
  })
})

describe('what an agent screen does not say', () => {
  it('ticks of a test run are not a plan', () => {
    expect(
      read(`
⏺ Bash(node --test)
  ⎿  ✔ keeps the placeholder (1.2ms)
     ✔ removes it (0.4ms)
`).plan,
    ).toBeNull()
  })

  it('the end of a plan whose start has scrolled away is not counted', () => {
    expect(
      read(`
     ☐ 补一条恢复回归测试
     ☐ 在 0.5 倍缩放下复测

⏺ Read(src/a.ts)
`).plan,
    ).toBeNull()
  })

  it('nor one whose first row is the rest of a step', () => {
    expect(
      read(`
       before the handoff is done
     ☒ 首帧提交后再移除 placeholder
     ☐ 补一条恢复回归测试

⏺ Read(src/a.ts)
`).plan,
    ).toBeNull()
  })

  it('a plan for an earlier message is over', () => {
    expect(
      read(`
⏺ Update Todos
  ⎿  ☒ One
     ☐ Two

❯ Leave it, look at the export instead

────────────────────────────────────────
❯
────────────────────────────────────────
`).plan,
    ).toBeNull()
  })

  it('a sentence is not a command, and a table is not a sentence', () => {
    const { actions, said } = read(`
⏺ Ran the tests again, they pass.
`)
    expect(actions).toEqual([])
    expect(said).toEqual(['Ran the tests again, they pass.'])
    expect(
      read(`
• Running lint and typecheck before the commit:
`).actions,
    ).toEqual([])
    const search = read(`
• Searched the codebase for other callers of restore and found
  none that wait for the first frame.
`)
    expect(search.actions).toEqual([])
    expect(search.said).toHaveLength(1)
    expect(
      isActivityKnown(
        read(`
PID    COMMAND      CPU
412    node vite    38%
`),
      ),
    ).toBe(false)
  })
})

describe('what has scrolled off the screen', () => {
  const before: AgentActivity = {
    plan: [{ state: 'current', text: 'One' }],
    actions: [{ kind: 'read', text: 'a.ts', change: null, result: '96 lines' }],
    said: ['Looking.'],
    asked: 'Fix it',
  }
  const next: AgentActivity = {
    plan: null,
    actions: [{ kind: 'run', text: 'pnpm test', change: null, result: null }],
    said: [],
    asked: null,
  }

  it('is still the newest of its kind while nothing was missed', () => {
    expect(followAgentActivity(before, next, true)).toEqual({ ...before, actions: next.actions })
  })

  it('is forgotten after a gap, and when somebody asks for something else', () => {
    expect(followAgentActivity(before, next, false)).toEqual(next)
    const other = { ...next, asked: 'Now the export' }
    expect(followAgentActivity(before, other, true)).toEqual(other)
    expect(followAgentActivity(before, { ...next, asked: 'Fix it' }, true).plan).toBe(before.plan)
  })
})

describe('the bar of a plan', () => {
  const plan = (done: number, all: number) =>
    planSegments(
      Array.from({ length: all }, (_, index) => ({
        state: index < done ? 'done' : index === done ? 'current' : 'open',
        text: '',
      })),
    )

  it('has a segment for each step, and is drawn to scale when they are too many', () => {
    expect(plan(1, 3)).toEqual(['done', 'current', 'open'])
    const long = plan(20, 40)
    expect(long).toHaveLength(16)
    expect(long.filter(state => state === 'done')).toHaveLength(8)
    expect(long[8]).toBe('current')
    expect(plan(40, 40).every(state => state === 'done')).toBe(true)
  })
})

describe('statements', () => {
  it('are whole sentences; short ones stay together', () => {
    expect(readStatements('Done. All 200 tests pass. I also removed the old v0.8 code.')).toEqual([
      'Done. All 200 tests pass.',
      'I also removed the old v0.8 code.',
    ])
    expect(readStatements('建议采用 B。要我把 A 的代码清掉吗？')).toEqual([
      '建议采用 B。',
      '要我把 A 的代码清掉吗？',
    ])
    expect(readStatements('1. Stops sooner. Never overshoots, on any of the axes.')).toHaveLength(1)
  })
})
