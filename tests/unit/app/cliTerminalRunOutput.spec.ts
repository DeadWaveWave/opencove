// @vitest-environment node
import { expect, it, vi } from 'vitest'
import {
  cursorOfForTests,
  linesAfterForTests as linesAfter,
  parseOutputCursor,
  terminalWaitExitCode,
  waitForTerminal,
} from '../../../src/app/cli/commands/terminalRun'
import { turnWaitProgress } from '../../../src/app/cli/core/agentTurnComposition'
import type { CliError } from '../../../src/app/cli/core/errors'
import { shellWord } from '../../../src/shared/utils/shellWord'
import { renderShellCommand } from '../../../src/shared/utils/shellCommand'

/** The point after these lines, as a terminal wait --after cursor carries it. */
const after = (lines: string[]) => parseOutputCursor(cursorOfForTests(lines))

/** The same point within one process, where the lines read are known. */
const known = (lines: string[]) => ({ ...after(lines), lines })

/** A full history: 5000 lines, the last ones given. */
const history = (...last: string[]) => [
  ...Array.from({ length: 5000 - last.length }, (_, index) => `line ${index}`),
  ...last,
]

it('reads the lines printed after the baseline while the history grows', () => {
  const baseline = after(['build', 'ready'])
  expect(linesAfter(['build', 'ready', 'PASS'], baseline, false)).toEqual(['PASS'])
  // A rewritten last line counts as new output.
  expect(linesAfter(['build', '60%'], after(['build', '50%']), false)).toEqual(['60%'])
  expect(linesAfter(['$ make'], after(['$ ']), false)).toEqual(['$ make'])
  // No output yet: everything counts.
  expect(linesAfter(['a'], after([]), false)).toEqual(['a'])
})

it('finds the baseline again in a full history scrolled by fewer or more lines than its anchor', () => {
  const before = history('compile', 'ok', '$ ')
  const baseline = after(before)
  for (const scrolled of [1, 2, 3, 7]) {
    const added = Array.from({ length: scrolled }, (_, index) => `new ${index}`)
    const now = [...before.slice(scrolled), ...added]
    expect(linesAfter(now, baseline, true), `scrolled ${scrolled}`).toEqual(added)
  }
  // The prompt typed on, then output: the rewritten line and what follows are new.
  const typed = [...before.slice(2), 'make test', 'PASS']
  typed[typed.length - 3] = '$ make test'
  expect(linesAfter(typed.slice(0, -1).concat('PASS'), baseline, true)).toEqual([
    '$ make test',
    'make test',
    'PASS',
  ])
})

it('never counts a line already read as new: repeated prompts, a lost anchor, a cleared screen', () => {
  // The same command again in a full history: the old prompt is typed on, the same lines follow.
  const before = history('$ make', 'done', '$ ')
  const now = [...before.slice(2), 'done', '$ ']
  now[now.length - 3] = '$ make'
  // Within one wait the lines read are known: the scroll is found exactly.
  expect(linesAfter(now, known(before), true)).toEqual(['$ make', 'done', '$ '])
  // A cursor knows only the last lines: the newest copy at its old place is taken for it, so the
  // repeat is not reported — never the older copy, which would report lines already read.
  expect(linesAfter(now, after(before), true)).toEqual([])
  // Read before the history filled: a newer copy below the old place is new output, never the anchor.
  const growing = before.slice(2)
  const later = [...growing.slice(2), 'x', '$ make', 'done', '$ ']
  expect(linesAfter(later, after(growing), true)).toEqual(['x', '$ make', 'done', '$ '])
  // Fewer lines than the count in a full history (wrapped rows joined): still found, not all new.
  expect(linesAfter(now.slice(5), after(history('a', 'b', 'c')), true)).toBeNull()
  const joined = [...before.slice(6), 'PASS']
  expect(linesAfter(joined, after(before), true)).toEqual(['PASS'])
  // The anchor scrolled out: which lines are new is unknown, and nothing earlier counts.
  const gone = history('PASS (earlier run)', 'compiling', 'compiling 2')
  expect(linesAfter(gone, after(['x', 'y', 'waiting']), true)).toBeNull()
  expect(linesAfter(gone, known(history('x', 'y', 'waiting')), true)).toBeNull()
  // A cleared screen below the cap: the baseline is gone, never "everything is new".
  expect(linesAfter(['PASS'], after(['build', 'ready']), false)).toBeNull()
  expect(linesAfter(['PASS', 'x'], known(['build', 'ready']), false)).toBeNull()
  expect(linesAfter(['other', 'lines', 'here'], after(['build', 'ready']), false)).toBeNull()
})

it('reads the one-hash cursor earlier CLIs printed', () => {
  const old = parseOutputCursor('2-' + cursorOfForTests(['ready']).slice(2))
  expect(old).toEqual({ count: 2, hashes: [cursorOfForTests(['ready']).slice(2)] })
  expect(linesAfter(['build', 'ready', 'PASS'], old, false)).toEqual(['PASS'])
  // In a full history it finds the newest copy at or above its place, not a later one.
  const full = history('ready', 'x', 'ready', 'PASS')
  const cursor = parseOutputCursor(`4998-${cursorOfForTests(['ready']).slice(2)}`)
  expect(linesAfter(full, cursor, true)).toEqual(['x', 'ready', 'PASS'])
})

it('encodes a cursor as line count and the hashes of the last three lines, and refuses any other text', () => {
  expect(cursorOfForTests(['build', 'ready'])).toMatch(/^2-[0-9a-f]{8}\.[0-9a-f]{8}$/)
  expect(cursorOfForTests(['a', 'b', 'c', 'd'])).toMatch(/^4-[0-9a-f]{8}(\.[0-9a-f]{8}){2}$/)
  expect(cursorOfForTests([])).toMatch(/^0-[0-9a-f]{8}$/)
  expect(cursorOfForTests(['a', 'b', 'c', 'ready'])).toBe(
    cursorOfForTests(['z', 'b', 'c', 'ready']),
  )
  expect(cursorOfForTests(['a', 'ready'])).not.toBe(cursorOfForTests(['b', 'ready']))
  for (const bad of [
    '',
    '12',
    '12-xyz',
    '-1-0000abcd',
    '3-0000ABCD',
    '3-0000abcd ',
    '1-0000abcd.0000abcd',
    '9-0000abcd.0000abcd.0000abcd.0000abcd',
  ]) {
    expect(() => parseOutputCursor(bad), bad).toThrow(
      expect.objectContaining({ code: 'cli.usage', exitCode: 2 }),
    )
  }
})

it('prints the resume command on stderr as the caller’s shell reads it', async () => {
  const resumeCommand = `opencove terminal wait --node term-1 --until ${shellWord("output:it's $x")}`
  for (const [shell, expected] of [
    ['posix', resumeCommand],
    ['powershell', renderShellCommand(resumeCommand, 'powershell')],
  ] as const) {
    let stderr = ''
    const ctx = {
      invoke: vi.fn(),
      io: { env: { OPENCOVE_SHELL: shell }, stderr: { write: (s: string) => void (stderr += s) } },
    } as unknown as Parameters<typeof waitForTerminal>[0]
    const start = {
      id: 'term-1',
      terminal: { sessionId: 's-1', state: 'running' },
    } as unknown as Parameters<typeof waitForTerminal>[1]
    const error = await waitForTerminal(ctx, start, {
      until: { kind: 'exit' },
      timeoutMs: 0,
      resumeCommand,
      announce: true,
    }).catch((e: CliError) => e)
    expect(stderr).toContain(`continue with: ${expected} (`)
    expect((error as CliError).hint).toBe(`Keep waiting: ${expected}`)
  }
  expect(renderShellCommand(resumeCommand, 'powershell')).toContain("'output:it''s $x'")
})

it('prints the agent turn resume command for the caller’s shell', () => {
  const ids = { nodeId: "it's", turnId: 'turn-1' }
  expect(turnWaitProgress(ids, { OPENCOVE_SHELL: 'powershell' })).toContain(
    'opencove agent wait --node "it\'s" --turn turn-1',
  )
  expect(
    turnWaitProgress({ ...ids, nodeId: "it's $x" }, { OPENCOVE_SHELL: 'powershell' }),
  ).toContain("--node 'it''s $x'")
})

it('exits 0 for a quiet wait, 1 for an output wait that ended without a match', () => {
  expect(terminalWaitExitCode({ matched: null, quiet: true, state: 'running' })).toBe(0)
  expect(terminalWaitExitCode({ matched: null, state: 'exited', exitCode: 0 })).toBe(1)
  expect(terminalWaitExitCode({ matched: 'ok', state: 'running' })).toBe(0)
})
